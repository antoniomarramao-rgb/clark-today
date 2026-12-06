const fs = require("fs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanText(s = "") {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRssEntries(xmlText, limit = 12) {
  const items = [];
  const blocks =
    xmlText.match(/<item[\s\S]*?<\/item>/gi) ||
    xmlText.match(/<entry[\s\S]*?<\/entry>/gi) ||
    [];

  for (const b of blocks.slice(0, limit)) {
    const t = b.match(/<title[\s\S]*?>([\s\S]*?)<\/title>/i);
    const d =
      b.match(/<description[\s\S]*?>([\s\S]*?)<\/description>/i) ||
      b.match(/<summary[\s\S]*?>([\s\S]*?)<\/summary>/i);
    const p =
      b.match(/<pubDate[\s\S]*?>([\s\S]*?)<\/pubDate>/i) ||
      b.match(/<updated[\s\S]*?>([\s\S]*?)<\/updated>/i);
    const l = b.match(/<link[\s\S]*?>([\s\S]*?)<\/link>/i);

    const title = cleanText(t?.[1] || "");
    const desc = cleanText(d?.[1] || "").slice(0, 220);
    const pubDate = cleanText(p?.[1] || "");
    const link = cleanText(l?.[1] || "");
    if (title) items.push({ title, desc, pubDate, link });
  }
  return items;
}

async function fetchSafe(label, url, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ClarkTodayBot/1.0)",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "it-IT,it;q=0.9,en;q=0.8"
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

async function getRss(label, urls, limit = 8) {
  for (const u of urls) {
    const raw = await fetchSafe(label, u);
    if (raw) {
      const list = parseRssEntries(raw, limit);
      if (list.length > 0) {
        console.log("[" + label + "] " + list.length + " voci da " + u);
        return list
          .map(
            (it, idx) =>
              idx +
              1 +
              ". [" +
              (it.pubDate || "recente") +
              "] " +
              it.title +
              (it.desc ? " - " + it.desc : "")
          )
          .join("\n");
      }
    }
  }
  return "Feed RSS non disponibile.";
}

function extractTvScheduleLines(html) {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");

  const blocks = withoutScripts.match(/<(?:tr|li|p|div|article)[^>]*>[\s\S]*?<\/(?:tr|li|p|div|article)>/gi) || [];
  const lines = [];

  for (const blk of blocks) {
    const line = cleanText(blk);
    if (line.length < 10 || line.length > 240) continue;
    if (/\b([01]?\d|2[0-3])[:.][0-5]\d\b/.test(line)) {
      lines.push(line);
    }
  }

  const uniq = [...new Set(lines)].slice(0, 140);
  if (uniq.length >= 6) return uniq.join("\n");

  const txt = cleanText(withoutScripts);
  const timeMatches = txt.match(/(?:^|\s)([01]?\d|2[0-3])[:.][0-5]\d\b[^0-9]{6,200}/g) || [];
  const uniqFallback = [...new Set(timeMatches.map((x) => x.trim()))].slice(0, 120);
  return uniqFallback.length >= 6 ? uniqFallback.join("\n") : txt.slice(0, 5000);
}

async function getSportTvSources() {
  const candidates = [
    { label: "Simone Salvador TV Oggi", url: "https://simonesalvador.it/sport-in-tv-oggi" },
    { label: "OA Sport Tag TV", url: "https://www.oasport.it/tag/sport-in-tv-oggi/" },
    { label: "GuidaTV Sport Oggi", url: "https://guidatv.quotidiano.net/sport/oggi/" },
    { label: "Virgilio Sport", url: "https://www.virgilio.it/sport/" },
    { label: "Simone Salvador Home", url: "https://www.simonesalvador.it/" }
  ];

  const out = [];
  for (const c of candidates) {
    const html = await fetchSafe(c.label, c.url, 8000);
    if (html) {
      const extracted = extractTvScheduleLines(html);
      if (extracted.length > 100) {
        console.log("[Sport TV] OK da " + c.label);
        out.push("[Fonte: " + c.url + "]\n" + extracted);
      }
    }
  }
  return out.length > 0 ? out.join("\n\n") : "Palinsesto TV sportivo non disponibile.";
}

function getTableLines(html, maxItems = 40) {
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const cleanRows = rows
    .map((r) => cleanText(r))
    .filter((t) => t.length > 8 && t.length < 200)
    .slice(0, maxItems);
  return cleanRows.length >= 4 ? cleanRows.join("\n") : cleanText(html).slice(0, 2200);
}

async function getMusicSources() {
  const srcs = [
    { name: "Billboard Singoli", url: "https://charts.billboard.it/" },
    { name: "Kworb iTunes Singoli", url: "https://kworb.net/charts/itunes/it.html" },
    { name: "Hit Parade Italia", url: "https://www.hitparadeitalia.it/" }
  ];
  const parts = [];
  for (const s of srcs) {
    const raw = await fetchSafe(s.name, s.url);
    if (raw) {
      const snip = getTableLines(raw, 40);
      if (snip.length > 80) {
        console.log("[" + s.name + "] OK");
        parts.push("[" + s.name + "]\n" + snip);
      }
    }
  }
  return parts.length > 0 ? parts.join("\n\n") : "Classifiche musicali non disponibili.";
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
          .map((d, i) => `${d}: min ${mins[i] ?? "?"}°C / max ${maxs[i] ?? "?"}°C (pioggia ${rains[i] ?? "?"}%)`)
          .join(" | ");
        return `${label} (attuale ${curTemp}°C) -> ${daysStr}`;
      })
      .join("\n");
  } catch {
    return "Dati meteo temporaneamente non disponibili.";
  }
}

async function collectSources() {
  const [
    politicsFeed,
    geopoliticsFeed,
    crimeFeed,
    economyFeed,
    sportResultsFeed,
    sportTvFeed,
    calabriaFeed,
    southWestMilanFeed,
    cinemaStreamingFeed,
    musicFeed,
    weatherFeed
  ] = await Promise.all([
    getRss(
      "Politica",
      [
        "https://www.ansa.it/sito/notizie/politica/politica_rss.xml",
        "https://www.ilfattoquotidiano.it/feed/"
      ],
      8
    ),
    getRss(
      "Geopolitica",
      [
        "https://www.ansa.it/sito/notizie/mondo/mondo_rss.xml",
        "https://xml2.corriereobjects.it/rss/esteri.xml"
      ],
      8
    ),
    getRss(
      "Cronaca",
      [
        "https://www.ansa.it/sito/notizie/cronaca/cronaca_rss.xml",
        "https://www.rainews.it/rss/togg"
      ],
      8
    ),
    getRss(
      "Economia e Mercati",
      [
        "https://www.ansa.it/sito/notizie/economia/economia_rss.xml",
        "https://xml2.corriereobjects.it/rss/economia.xml"
      ],
      8
    ),
    getRss(
      "Risultati Sport",
      [
        "https://www.oasport.it/feed/",
        "https://www.ansa.it/sito/notizie/sport/sport_rss.xml"
      ],
      18
    ),
    getSportTvSources(),
    getRss(
      "Calabria",
      [
        "https://www.ansa.it/calabria/notizie/calabria_rss.xml",
        "https://www.lacnews24.it/feed/",
        "https://www.strill.it/feed/"
      ],
      10
    ),
    getRss(
      "Sud-Ovest Milanese",
      [
        "https://giornaledeinavigli.it/feed/",
        "https://www.ansa.it/lombardia/notizie/lombardia_rss.xml"
      ],
      10
    ),
    getRss(
      "Cinema e Serie TV",
      [
        "https://www.ansa.it/sito/notizie/cultura/cinema/cinema_rss.xml",
        "https://www.badtaste.it/feed/",
        "https://www.everyeye.it/serie-tv/rss/"
      ],
      10
    ),
    getMusicSources(),
    getWeatherMultiDay()
  ]);

  return [
    "### Politica e Sondaggi\n" + politicsFeed,
    "### Geopolitica\n" + geopoliticsFeed,
    "### Cronaca Italiana\n" + crimeFeed,
    "### Finanza e Asset\n" + economyFeed,
    "### Risultati Sportivi (Giorno Precedente)\n" + sportResultsFeed,
    "### Programmazione TV Sportiva (Oggi)\n" + sportTvFeed,
    "### Calabria (Notizie ed Eventi)\n" + calabriaFeed,
    "### Sud-Ovest Milanese e Milano\n" + southWestMilanFeed,
    "### Cinema e Serie TV\n" + cinemaStreamingFeed,
    "### Musica e Classifiche\n" + musicFeed,
    "### Meteo Oggi e Prossimi Giorni\n" + weatherFeed
  ].join("\n\n");
}

async function callGemini(models, prompt, apiKey, retries = 2) {
  let lastErr = new Error("Errore Gemini API");
  for (const model of models) {
    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      model +
      ":generateContent?key=" +
      encodeURIComponent(apiKey);

    for (let i = 1; i <= retries; i++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 120000);

      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        const data = await res.json();
        if (res.ok) {
          console.log("OK da " + model + " (tentativo " + i + ")");
          return data;
        }
        const msg = data.error?.message || "Errore API";
        lastErr = new Error(msg);
        const busy =
          res.status === 503 ||
          res.status === 429 ||
          /high demand|overloaded|try again later|temporarily/i.test(msg);
        if (busy) {
          const wait = i * 15000;
          console.warn("[" + model + "] Picco carico. Attesa " + wait / 1000 + "s...");
          await sleep(wait);
          continue;
        }
        break;
      } catch (err) {
        clearTimeout(timeoutId);
        lastErr = err;
        const wait = i * 15000;
        console.warn(
          "[" +
            model +
            "] Errore/timeout rete (" +
            (err.cause?.code || err.message) +
            "). Attesa " +
            wait / 1000 +
            "s..."
        );
        await sleep(wait);
      }
    }
  }
  throw lastErr;
}

function makePrompt(dateString, sourcesContext) {
  const schema = [
    "{",
    '  "dateString": "' + dateString + '",',
    '  "editionNumber": "Edizione 19 Pagine",',
    '  "price": "Edizione Digitale Quotidiana",',
    '  "frontPage": { "kicker": "...", "headline": "...", "deck": "...", "leadSummary": "...", "headlinesIndex": [{"page":2,"section":"...","title":"...","summary":"..."}] },',
    '  "politics": { "page2Articles": [{"title":"...","deck":"...","body":["...","..."]}], "page3Articles": [{"title":"...","deck":"...","body":["...","..."]}], "partiesAnalysis": [{"partyOrSide":"...","analysis":"..."}], "pollsOverview": "..." },',
    '  "geopolitics": { "page4Articles": [{"title":"...","deck":"...","causes":"...","currentEvents":"...","outlook":"..."}], "page5Articles": [{"title":"...","deck":"...","causes":"...","currentEvents":"...","outlook":"..."}] },',
    '  "crime": { "page6Articles": [{"title":"...","deck":"...","body":["...","..."],"investigationStatus":"..."}], "page7Articles": [{"title":"...","deck":"...","body":["...","..."],"investigationStatus":"..."}] },',
    '  "finance": { "assetsOverview": [{"category":"Borse | ETF | Valute | Cripto | Materie Prime | Investimenti","status":"...","delta":"...","note":"..."}], "page8Analysis": ["...","..."], "page9Analysis": ["...","..."], "spotlightAsset": {"name":"...","whyPerformant":"...","keyRisks":"..."} },',
    '  "sports": { "yesterdayDateRef": "...", "yesterdayResultsTable": [{"sport":"...","eventMatch":"...","result":"...","status":"Finale"}], "tvDateRef": "...", "tvScheduleTable": [{"time":"...","sport":"...","event":"...","channel":"..."}] },',
    '  "calabria": { "page12News": [{"title":"...","detail":"..."}], "page13Events": [{"title":"...","kind":"Gratuito | A pagamento","whenWhere":"...","detail":"..."}] },',
    '  "milanSouthWest": { "page14SouthWestNews": [{"title":"...","detail":"..."}], "page15Events": [{"area":"Sud-Ovest / Milano / Hinterland","title":"...","kind":"Gratuito | A pagamento","whenWhere":"...","detail":"..."}] },',
    '  "screen": { "page16Releases": [{"title":"...","format":"Film | Serie TV","platformOrCinema":"...","releaseDate":"...","reviewVerdict":"..."}], "page17Releases": [{"title":"...","format":"Film | Serie TV","platformOrCinema":"...","releaseDate":"...","reviewVerdict":"..."}] },',
    '  "music": { "top20Italian": ["1. ..."], "chart10YearsAgo": ["1. ..."], "chart20YearsAgo": ["1. ..."], "chart30YearsAgo": ["1. ..."] },',
    '  "almanac": { "saintOfDay": {"name":"...","note":"..."}, "weather": {"todayLombardy":"...","todayCalabria":"...","nextDays":"..."}, "horoscope": [{"sign":"...","score":".../10","text":"..."}] }',
    "}"
  ].join("\n");

  return [
    'Sei il direttore di "Clark Today". Prepara l\'edizione completa a 19 pagine aggiornata a: ' + dateString + ".",
    "Usa esclusivamente i fatti e le fonti fornite qui sotto, senza inventare dati non presenti; indica 'Da verificare' quando manca un dettaglio.",
    "- Pagina 1 (frontPage): prima pagina classica con titolo principale e indice dei principali titoli delle pagine interne (headlinesIndex).",
    "- Pagine 2-3 (politics): temi politici italiani, analisi degli schieramenti (partiesAnalysis) e quadro sondaggi (pollsOverview).",
    "- Pagine 4-5 (geopolitics): eventi internazionali con analisi esplicita di cause, eventi correnti e prospettive future.",
    "- Pagine 6-7 (crime): cronaca italiana con racconto dei casi e stato delle inchieste.",
    "- Pagine 8-9 (finance): borse, ETF, valute, criptovalute, materie prime, investimenti e approfondimento sull'asset più performante in prospettiva (spotlightAsset).",
    "- Pagine 10-11 (sports): risultati del giorno prima in forma tabellare in stile Diretta.it (yesterdayResultsTable) e programma TV sportivo di oggi in stile Simone Salvador (tvScheduleTable, orario, disciplina, evento, canale/piattaforma).",
    "- Pagine 12-13 (calabria): notizie della Calabria e eventi (feste, concerti, opere teatrali...) gratuiti o a pagamento.",
    "- Pagine 14-15 (milanSouthWest): notizie del Sud-Ovest milanese (Il Giornale dei Navigli) e eventi gratuiti o a pagamento a Milano e hinterland.",
    "- Pagine 16-17 (screen): serie TV e film in uscita oggi e nei prossimi giorni su streaming e cinema, con giudizio delle recensioni.",
    "- Pagina 18 (music): top 20 brani italiani del momento (solo singoli) e classifiche dei brani più ascoltati 10, 20 e 30 anni fa.",
    "- Pagina 19 (almanac): oroscopo del giorno con punteggio (es. 8/10), meteo di oggi e dei giorni futuri, e santo del giorno.",
    "",
    "Restituisci SOLO JSON valido (senza ```json) con questa struttura:",
    "",
    schema,
    "",
    "FONTI RACCOLTE:",
    sourcesContext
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
  const sourcesContext = await collectSources();
  const prompt = makePrompt(dateString, sourcesContext);
  const data = await callGemini(
    ["gemini-3.8-flash", "gemini-3.6-flash"],
    prompt,
    process.env.GEMINI_API_KEY,
    2
  );

  const rawText = (data.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("");
  const match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error("JSON non valido dal modello.");
  }

  const parsed = JSON.parse(match[0]);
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
    JSON.stringify(parsed, null, 2) +
    ";" +
    html.slice(jsonEnd);

  fs.writeFileSync("index.html", html, "utf8");
  console.log("index.html aggiornato con successo (schema 19 pagine).");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
