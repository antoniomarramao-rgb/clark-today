const fs = require("fs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchSafe(label, url, timeoutMs = 7000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ClarkTodayBot/1.0)",
        "Accept": "application/json,text/plain,*/*"
      }
    });
    if (!res.ok) {
      console.warn("[" + label + "] HTTP " + res.status);
      return null;
    }
    return await res.text();
  } catch (e) {
    const causeMsg = e?.cause?.code || e?.cause?.message || e?.message || "timeout";
    console.warn("[" + label + "] Salto fonte (" + causeMsg + ")");
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getWeatherMultiDay() {
  try {
    const omUrl =
      "https://api.open-meteo.com/v1/forecast?latitude=45.4642,38.1113&longitude=9.1900,15.6473&current=temperature_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=5&timezone=Europe/Rome";
    const omRaw = await fetchSafe("Open-Meteo 5gg", omUrl, 7000);
    if (!omRaw) return "Dati meteo non disponibili.";

    const j = JSON.parse(omRaw);
    const arr = Array.isArray(j) ? j : [j];
    const areas = ["Milano / Lombardia", "Reggio Calabria / Calabria"];

    return arr
      .map((loc, idx) => {
        const label = areas[idx] || "Area";
        const curTemp = loc.current?.temperature_2m ?? "n/d";
        const dates = loc.daily?.time || [];
        const maxs = loc.daily?.temperature_2m_max || [];
        const mins = loc.daily?.temperature_2m_min || [];
        const rains = loc.daily?.precipitation_probability_max || [];
        const daysStr = dates
          .map(
            (d, i) =>
              `${d}: min ${mins[i] ?? "?"}°C / max ${maxs[i] ?? "?"}°C (pioggia ${rains[i] ?? "?"}%)`
          )
          .join(" | ");
        return `${label} (attuale ${curTemp}°C) -> ${daysStr}`;
      })
      .join("\n");
  } catch {
    return "Dati meteo temporaneamente non disponibili.";
  }
}

async function callGeminiWithSearch(models, prompt, apiKey, retries = 1) {
  let lastErr = new Error("Errore Gemini API");
  for (const model of models) {
    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      model +
      ":generateContent?key=" +
      encodeURIComponent(apiKey);

    for (let i = 1; i <= retries; i++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 90000);

      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            tools: [{ google_search: {} }]
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        const data = await res.json();
        if (res.ok) {
          console.log("OK (Google Search) da " + model + " (tentativo " + i + ")");
          return data;
        }
        const msg = data.error?.message || "Errore API";
        lastErr = new Error(msg);
        const busy =
          res.status === 503 ||
          res.status === 429 ||
          /high demand|overloaded|try again later|temporarily/i.test(msg);
        if (busy) {
          console.warn("[" + model + "] Picco carico (tentativo " + i + "). Attesa 6s...");
          await sleep(6000);
          continue;
        }
        break;
      } catch (err) {
        clearTimeout(timeoutId);
        lastErr = err;
        const reason =
          err.name === "AbortError" ? "timeout 90s" : err.cause?.code || err.message;
        console.warn("[" + model + "] " + reason + " (tentativo " + i + "). Attesa 6s...");
        await sleep(6000);
      }
    }
  }
  throw lastErr;
}

function extractJsonObject(data) {
  const rawText = (data.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("");
  const match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error("JSON non valido dal modello.");
  }
  return JSON.parse(match[0]);
}

function makePart1Prompt(dateString) {
  const schema = [
    "{",
    '  "frontPage": { "kicker": "...", "headline": "...", "deck": "...", "leadSummary": "...", "headlinesIndex": [{"page":2,"section":"...","title":"...","summary":"..."}] },',
    '  "politics": { "page2Articles": [{"title":"...","deck":"...","body":["...","..."]}], "page3Articles": [{"title":"...","deck":"...","body":["...","..."]}], "partiesAnalysis": [{"partyOrSide":"...","analysis":"..."}], "pollsOverview": "..." },',
    '  "geopolitics": { "page4Articles": [{"title":"...","deck":"...","causes":"...","currentEvents":"...","outlook":"..."}], "page5Articles": [{"title":"...","deck":"...","causes":"...","currentEvents":"...","outlook":"..."}] },',
    '  "crime": { "page6Articles": [{"title":"...","deck":"...","body":["...","..."],"investigationStatus":"..."}], "page7Articles": [{"title":"...","deck":"...","body":["...","..."],"investigationStatus":"..."}] }',
    "}"
  ].join("\n");

  return [
    'Sei il direttore del quotidiano "Clark Today" (Parte 1: Pagine 1-7) per la data: ' + dateString + ".",
    "Usa Google Search per raccogliere notizie italiane e internazionali aggiornate, sondaggi politici recenti, casi di cronaca e inchieste.",
    "- Pagina 1 (frontPage): prima pagina classica con apertura e principali titoli interni (headlinesIndex).",
    "- Pagine 2-3 (politics): temi politici italiani, analisi degli schieramenti (partiesAnalysis) e sondaggi aggiornati (pollsOverview).",
    "- Pagine 4-5 (geopolitics): eventi internazionali con analisi strutturata di cause, eventi correnti e prospettive future.",
    "- Pagine 6-7 (crime): principali fatti di cronaca italiana e inchieste in corso con stato giudiziario/investigativo.",
    "Restituisci SOLO un oggetto JSON valido (senza markdown ```json) con questa struttura:",
    schema
  ].join("\n");
}

function makePart2Prompt(dateString) {
  const schema = [
    "{",
    '  "finance": { "assetsOverview": [{"category":"Borse | ETF | Valute | Cripto | Materie Prime | Investimenti","status":"...","delta":"...","note":"..."}], "page8Analysis": ["...","..."], "page9Analysis": ["...","..."], "spotlightAsset": {"name":"...","whyPerformant":"...","keyRisks":"..."} },',
    '  "sports": { "yesterdayDateRef": "...", "yesterdayResultsTable": [{"sport":"...","eventMatch":"...","result":"...","status":"Finale"}], "tvDateRef": "...", "tvScheduleTable": [{"time":"...","sport":"...","event":"...","channel":"..."}] },',
    '  "calabria": { "page12News": [{"title":"...","detail":"..."}], "page13Events": [{"title":"...","kind":"Gratuito | A pagamento","whenWhere":"...","detail":"..."}] },',
    '  "milanSouthWest": { "page14SouthWestNews": [{"title":"...","detail":"..."}], "page15Events": [{"area":"Sud-Ovest / Milano / Hinterland","title":"...","kind":"Gratuito | A pagamento","whenWhere":"...","detail":"..."}] }',
    "}"
  ].join("\n");

  return [
    'Sei il direttore del quotidiano "Clark Today" (Parte 2: Pagine 8-15) per la data: ' + dateString + ".",
    "Usa Google Search per dati aggiornati su mercati finanziari, risultati sportivi del giorno prima, palinsesto TV sportivo di oggi (in stile simonesalvador.it), notizie ed eventi in Calabria e nel Sud-Ovest Milanese / Milano.",
    "- Pagine 8-9 (finance): borse, ETF, valute, criptovalute, materie prime, investimenti e approfondimento sull'asset più performante in prospettiva (spotlightAsset).",
    "- Pagine 10-11 (sports): risultati del giorno prima in tabella sintetica in stile Diretta.it (yesterdayResultsTable) e programma TV sportivo di oggi (tvScheduleTable: orario, sport, evento, canale).",
    "- Pagine 12-13 (calabria): notizie della Calabria ed eventi (feste, concerti, opere teatrali...) gratuiti o a pagamento.",
    "- Pagine 14-15 (milanSouthWest): notizie del Sud-Ovest milanese (Il Giornale dei Navigli e area) ed eventi gratuiti o a pagamento a Milano e hinterland.",
    "Restituisci SOLO un oggetto JSON valido (senza markdown ```json) con questa struttura:",
    schema
  ].join("\n");
}

function makePart3Prompt(dateString, weatherContext) {
  const schema = [
    "{",
    '  "screen": { "page16Releases": [{"title":"...","format":"Film | Serie TV","platformOrCinema":"...","releaseDate":"...","reviewVerdict":"..."}], "page17Releases": [{"title":"...","format":"Film | Serie TV","platformOrCinema":"...","releaseDate":"...","reviewVerdict":"..."}] },',
    '  "music": { "top20Italian": ["1. ..."], "chart10YearsAgo": ["1. ..."], "chart20YearsAgo": ["1. ..."], "chart30YearsAgo": ["1. ..."] },',
    '  "almanac": { "saintOfDay": {"name":"...","note":"..."}, "weather": {"todayLombardy":"...","todayCalabria":"...","nextDays":"..."}, "horoscope": [{"sign":"...","score":".../10","text":"..."}] }',
    "}"
  ].join("\n");

  return [
    'Sei il direttore del quotidiano "Clark Today" (Parte 3: Pagine 16-19) per la data: ' + dateString + ".",
    "Usa Google Search per uscite cinema e serie TV (oggi e prossimi giorni con giudizio recensioni), top 20 brani italiani attuali, brani più ascoltati 10, 20 e 30 anni fa, santo del giorno e oroscopo con punteggio.",
    "Per il meteo usa questi dati reali raccolti:\n" + weatherContext,
    "Restituisci SOLO un oggetto JSON valido (senza markdown ```json) con questa struttura:",
    schema
  ].join("\n");
}

async function run() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY mancante.");
  }

  const nowIt = new Date().toLocaleDateString("it-IT", {
    timeZone: "Europe/Rome",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });
  const dateString = nowIt.charAt(0).toUpperCase() + nowIt.slice(1);

  const weatherContext = await getWeatherMultiDay();
  const models = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"];

  const res1 = await callGeminiWithSearch(models, makePart1Prompt(dateString), process.env.GEMINI_API_KEY, 1);
  const part1 = extractJsonObject(res1);

  const res2 = await callGeminiWithSearch(models, makePart2Prompt(dateString), process.env.GEMINI_API_KEY, 1);
  const part2 = extractJsonObject(res2);

  const res3 = await callGeminiWithSearch(models, makePart3Prompt(dateString, weatherContext), process.env.GEMINI_API_KEY, 1);
  const part3 = extractJsonObject(res3);

  const fullEdition = {
    dateString,
    editionNumber: "Edizione 19 Pagine",
    price: "Edizione Digitale Quotidiana",
    ...part1,
    ...part2,
    ...part3
  };

  let html = fs.readFileSync("index.html", "utf8");
  const startMatch = html.match(/(?:const|let|var)\s+DEFAULT_EDITION\s*=\s*/);
  if (!startMatch) {
    throw new Error("Marcatore DEFAULT_EDITION non trovato in index.html");
  }

  const jsonStart = startMatch.index + startMatch[0].length;
  const endMatch = html.slice(jsonStart).match(/\n\s*(?:const|let|var)\s+PAGE_NAMES\b/);
  if (!endMatch) {
    throw new Error("Marcatore PAGE_NAMES non trovato dopo DEFAULT_EDITION in index.html");
  }

  const jsonEnd = jsonStart + endMatch.index;
  html =
    html.slice(0, jsonStart) +
    JSON.stringify(fullEdition, null, 2) +
    ";" +
    html.slice(jsonEnd);

  fs.writeFileSync("index.html", html, "utf8");
  console.log("index.html aggiornato con successo (19 pagine con Google Search grounding).");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
