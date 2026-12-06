const fs = require("fs");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cleanText(str = "") {
  return str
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

function parseRssItems(xmlText, limit = 6) {
  const items = [];
  const itemMatches = xmlText.match(/<item[\s\S]*?<\/item>/gi) || xmlText.match(/<entry[\s\S]*?<\/entry>/gi) || [];

  for (const block of itemMatches.slice(0, limit)) {
    const titleMatch = block.match(/<title[\s\S]*?>([\s\S]*?)<\/title>/i);
    const descMatch =
      block.match(/<description[\s\S]*?>([\s\S]*?)<\/description>/i) ||
      block.match(/<summary[\s\S]*?>([\s\S]*?)<\/summary>/i);
    const dateMatch =
      block.match(/<pubDate[\s\S]*?>([\s\S]*?)<\/pubDate>/i) ||
      block.match(/<updated[\s\S]*?>([\s\S]*?)<\/updated>/i);

    const title = cleanText(titleMatch?.[1] || "");
    const description = cleanText(descMatch?.[1] || "").slice(0, 180);
    const pubDate = cleanText(dateMatch?.[1] || "");

    if (title) {
      items.push({ title, description, pubDate });
    }
  }
  return items;
}

async function fetchUrlSafe(name, url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "it-IT,it;q=0.9,en;q=0.8"
      }
    });

    if (!res.ok) {
      console.warn(`[${name}] HTTP ${res.status} su ${url}`);
      return null;
    }

    return await res.text();
  } catch (err) {
    console.warn(`[${name}] Errore/timeout su ${url}: ${err.message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function collectRssWithFallback(name, urls, limit = 6) {
  for (const url of urls) {
    const raw = await fetchUrlSafe(name, url);
    if (raw) {
      const items = parseRssItems(raw, limit);
      if (items.length > 0) {
        console.log(`[${name}] Recuperati ${items.length} elementi da ${url}`);
        return items
          .map((it, i) => `${i + 1}. [${it.pubDate || "recente"}] ${it.title}${it.description ? ` — ${it.description}` : ""}`)
          .join("\n");
      }
    }
  }
  return "Nessun feed RSS disponibile al momento su fonte primaria o alternativa.";
}

function extractSportTvLines(htmlText, maxLines = 35) {
  const cleaned = cleanText(htmlText);
  const timeMatches = cleaned.match(/(?:^|\s)([01]?\d|2[0-3]):[0-5]\d\b[^0-9]{10,140}/g) || [];
  const unique = [...new Set(timeMatches.map((s) => s.trim()))].slice(0, maxLines);
  if (unique.length >= 5) {
    return unique.join("\n");
  }
  return cleaned.slice(0, 1800);
}

async function collectSportTv() {
  const urls = [
    "https://guidatv.quotidiano.net/sport/oggi/",
    "https://www.simonesalvador.it/"
  ];

  for (const url of urls) {
    const raw = await fetchUrlSafe("Sport TV", url);
    if (raw) {
      const extracted = extractSportTvLines(raw, 35);
      if (extracted.length > 100) {
        console.log(`[Sport TV] Estratti dati da ${url}`);
        return `[Fonte: ${url}]\n${extracted}`;
      }
    }
  }
  return "Palinsesto TV sportivo non accessibile automaticamente al momento.";
}

function extractSinglesLines(htmlText, maxLines = 35) {
  const rowMatches = htmlText.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const rows = rowMatches
    .map((tr) => cleanText(tr))
    .filter((txt) => txt.length > 8 && txt.length < 180)
    .slice(0, maxLines);

  if (rows.length >= 5) {
    return rows.join("\n");
  }

  return cleanText(htmlText).slice(0, 1800);
}

async function collectSinglesCharts() {
  const sources = [
    { name: "Billboard Italia Singoli", url: "https://charts.billboard.it/" },
    { name: "Kworb iTunes Singoli Italia", url: "https://kworb.net/charts/itunes/it.html" },
    { name: "Hit Parade Italia", url: "https://www.hitparadeitalia.it/" }
  ];

  const blocks = [];
  for (const src of sources) {
    const raw = await fetchUrlSafe(src.name, src.url);
    if (raw) {
      const snippet = extractSinglesLines(raw, 30);
      if (snippet.length > 80) {
        console.log(`[${src.name}] Estratti dati da ${src.url}`);
        blocks.push(`[${src.name} — ${src.url}]\n${snippet}`);
      }
    }
  }

  return blocks.length > 0 ? blocks.join("\n\n") : "Classifiche singoli non disponibili al momento.";
}

async function collectHtmlWithFallback(name, urls, maxChars = 1500) {
  for (const url of urls) {
    const raw = await fetchUrlSafe(name, url);
    if (raw) {
      const text = cleanText(raw).slice(0, maxChars);
      if (text.length > 150) {
        console.log(`[${name}] Estratto testuale (${text.length} car.) da ${url}`);
        return `[Fonte: ${url}]\n${text}`;
      }
    }
  }
  return "Contenuto HTML non accessibile automaticamente al momento.";
}

async function collectWeatherWithFallback() {
  const ilMeteoText = await collectHtmlWithFallback("Meteo (iLMeteo)", [
    "https://www.ilmeteo.it/meteo/Milano",
    "https://www.ilmeteo.it/meteo/Reggio+Calabria"
  ], 900);

  const openMeteoRaw = await fetchUrlSafe(
    "Meteo Fallback (Open-Meteo)",
    "https://api.open-meteo.com/v1/forecast?latitude=45.4642,38.1113&longitude=9.1900,15.6473&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Europe/Rome"
  );

  let openMeteoSummary = "Open-Meteo non disponibile.";
  if (openMeteoRaw) {
    try {
      const json = JSON.parse(openMeteoRaw);
      const list = Array.isArray(json) ? json : [json];
      const labels = ["Milano (Lombardia)", "Reggio Calabria (Calabria)"];
      openMeteoSummary = list
        .map((loc, idx) => {
          const area = labels[idx] || `Area ${idx + 1}`;
          const currTemp = loc.current?.temperature_2m;
          const maxT = loc.daily?.temperature_2m_max?.[0];
          const minT = loc.daily?.temperature_2m_min?.[0];
          const rainProb = loc.daily?.precipitation_probability_max?.[0];
          return `${area}: attuale ${currTemp ?? "n/d"}°C, min ${minT ?? "n/d"}°C / max ${maxT ?? "n/d"}°C, prob. precipitazioni ${rainProb ?? "n/d"}%.`;
        })
        .join(" | ");
    } catch {
      openMeteoSummary = "Errore parsing Open-Meteo.";
    }
  }

  return `Dati Open-Meteo: ${openMeteoSummary}\nEstratto iLMeteo: ${ilMeteoText}`;
}

async function collectAllSources() {
  const [
    ansaGeneral,
    fattoQuotidiano,
    corriere,
    oaSport,
    sportTvData,
    giornaleNavigli,
    quotidianoCalabria,
    weatherSummary,
    singlesChartsData
  ] = await Promise.all([
    collectRssWithFallback("ANSA / Generaliste", [
      "https://www.ansa.it/sito/notizie/cronaca/cronaca_rss.xml",
      "https://www.ansa.it/sito/ansait_rss.xml",
      "https://www.rainews.it/rss/togg"
    ], 6),
    collectRssWithFallback("Il Fatto Quotidiano / Approfondimenti", [
      "https://www.ilfattoquotidiano.it/feed/",
      "https://www.ansa.it/sito/notizie/politica/politica_rss.xml"
    ], 6),
    collectRssWithFallback("Corriere / Esteri & Economia", [
      "https://xml2.corriereobjects.it/rss/homepage.xml",
      "https://www.ansa.it/sito/notizie/mondo/mondo_rss.xml",
      "https://www.ansa.it/sito/notizie/economia/economia_rss.xml"
    ], 6),
    collectRssWithFallback("OA Sport / Sport", [
      "https://www.oasport.it/feed/",
      "https://www.oasport.it/category/sport/feed/",
      "https://www.ansa.it/sito/notizie/sport/sport_rss.xml"
    ], 8),
    collectSportTv(),
    collectRssWithFallback("Giornale dei Navigli / Milano", [
      "https://giornaledeinavigli.it/feed/",
      "https://www.ansa.it/lombardia/notizie/lombardia_rss.xml"
    ], 6),
    collectRssWithFallback("Quotidiano della Calabria / Calabria", [
      "https://www.quotidianodelsud.it/calabria/feed/",
      "https://www.ansa.it/calabria/notizie/calabria_rss.xml"
    ], 6),
    collectWeatherWithFallback(),
    collectSinglesCharts()
  ]);

  return [
    `### Notizie Generaliste (ANSA / alternative)\n${ansaGeneral}`,
    `### Approfondimenti e Politica (Il Fatto Quotidiano / alternative)\n${fattoQuotidiano}`,
    `### Corriere e Scenari (Corriere / Mondo / Economia)\n${corriere}`,
    `### Risultati Giorno Precedente (OA Sport / alternative sport)\n${oaSport}`,
    `### Programmazione Eventi Sportivi TV di Oggi\n${sportTvData}`,
    `### Cronache e Eventi Milano / Navigli\n${giornaleNavigli}`,
    `### Cronache e Eventi Calabria\n${quotidianoCalabria}`,
    `### Meteo Lombardia e Calabria\n${weatherSummary}`,
    `### Classifiche Singoli Musicali\n${singlesChartsData}`
  ].join("\n\n");
}

async function callGeminiWithRetry(models, prompt, apiKey, retriesPerModel = 2) {
  let lastError = null;

  for (const modelName of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;

    for (let attempt = 1; attempt <= retriesPerModel; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        })
      });

      const data = await res.json();
      if (res.ok) {
        console.log(`Risposta ricevuta dal modello "${modelName}" al tentativo ${attempt}.`);
        return data;
      }

      const message = data.error?.message || "Errore durante la chiamata a Gemini API";
      lastError = new Error(message);

      const isTemporaryLoad =
        res.status === 503 ||
        res.status === 429 ||
        /high demand|overloaded|try again later|temporarily/i.test(message);

      if (isTemporaryLoad) {
        const waitMs = attempt * 15000;
        console.warn(`[${modelName}] Tentativo ${attempt}/${retriesPerModel} in sovraccarico (${message}). Attesa ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }

      break;
    }
  }

  throw lastError || new Error("Tutti i tentativi verso Gemini API sono falliti.");
}

function buildPrompt(dateString, sourcesContext) {
  const schemaExample = [
    "{",
    `  "dateString": "${dateString}",`,
    '  "editionNumber": "Edizione Quotidiana Autonoma",',
    '  "price": "Edizione Digitale Quotidiana",',
    '  "frontPage": { "kicker": "...", "headline": "...", "deck": "...", "leadSummary": "...", "teasers": [{"page":2,"section":"...","title":"...","text":"..."}] },',
    '  "politics": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "positions": [{"side":"...","stance":"..."}], "objectiveVerdict": "..." },',
    '  "geopolitics": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "historicalContext": "...", "futureOutlook": "..." },',
    '  "crime": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "timeline": ["...","...","..."], "judicialStatus": "..." },',
    '  "economy": { "headline": "...", "deck": "...", "metrics": [{"label":"...","value":"...","delta":"..."}], "editorial": ["...","...","..."], "investmentThesis": "..." },',
    '  "sportResults": { "dateRef": "...", "disciplines": [{"name":"...","detail":"..."}] },',
    '  "sportTv": { "sourceNote": "...", "events": [{"time":"...","sport":"...","event":"...","channel":"..."}] },',
    '  "eventsMilan": { "area": "...", "items": [{"type":"...","title":"...","detail":"..."}] },',
    '  "eventsCalabria": { "area": "...", "items": [{"type":"...","title":"...","detail":"..."}] },',
    '  "almanac": { "saint": {"name":"...","description":"..."}, "weather": {"lombardy":"...","calabria":"..."}, "horoscope": [{"sign":"...","text":"..."}] },',
    '  "music": { "currentLabel": "...", "currentTop10": ["1. ..."], "decades": [{"year":"10 Anni Fa","songs":["1. ..."]},{"year":"20 Anni Fa","songs":["1. ..."]},{"year":"30 Anni Fa","songs":["1. ..."]}] }',
    "}"
  ].join("\n");

  return [
    `Sei il direttore del quotidiano italiano "Clark Today". Prepara un'edizione giornaliera completa, precisa e aggiornata alla data odierna: ${dateString}.`,
    "Usa le fonti raccolte qui sotto per ciascuna sezione richiesta:",
    "- Notizie generaliste ed editoriali (politica, geopolitica, cronaca, economia): basati su ANSA, Il Fatto Quotidiano e Corriere della Sera (e relative alternative).",
    `- Risultati del giorno prima ("sportResults"): basati su OA Sport o fonti sportive alternative, privilegiando i risultati/eventi della giornata precedente rispetto a ${dateString}.`,
    '- Programmazione eventi sportivi TV di oggi ("sportTv"): estrai dagli estratti di guida TV sportiva gli eventi con orario, disciplina/evento e canale/emittente reale. Se un orario o canale non e esplicitamente presente nell estratto, scrivi "Da verificare" invece di inventarlo.',
    '- Cronache locali ed eventi ("eventsMilan" ed "eventsCalabria"): basati sulle fonti di Milano/Navigli e Calabria, evitando date passate.',
    '- Meteo ("almanac.weather"): basati sui dati meteo forniti per Lombardia e Calabria.',
    '- Musica ("music"): mostra ESCLUSIVAMENTE singoli (canzoni/tracce singole con titolo del singolo e artista), MAI album, dischi, colonne sonore intere o compilation. In "currentTop10" inserisci 10 singoli attuali dalle classifiche dei singoli raccolte; in "decades" (10, 20 e 30 anni fa) inserisci singoli iconici o di classifica dei rispettivi anni.',
    "",
    "Regole di precisione:",
    "- Non inventare MAI orari TV o punteggi non presenti nelle fonti.",
    "- Restituisci SOLO un oggetto JSON valido (senza markdown ```json) con questa esatta struttura:",
    "",
    schemaExample,
    "",
    "FONTI RACCOLTE OGGI:",
    sourcesContext
  ].join("\n");
}

async function run() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY non impostata nei Secrets.");
  }

  const nowIt = new Date().toLocaleDateString("it-IT", {
    timeZone: "Europe/Rome",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });
  const dateString = nowIt.charAt(0).toUpperCase() + nowIt.slice(1);

  const sourcesContext = await collectAllSources();
  const prompt = buildPrompt(dateString, sourcesContext);

  const data = await callGeminiWithRetry(["gemini-3.8-flash", "gemini-3.6-flash"], prompt, process.env.GEMINI_API_KEY, 2);

  const rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  const match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error("Il modello non ha restituito un JSON valido.");
  }

  const parsed = JSON.parse(match[0]);
  let html = fs.readFileSync("index.html", "utf8");
  const markerStart = "const DEFAULT_EDITION = ";
  const markerEnd = ";\n\n    const PAGE_NAMES = ";
  const startIdx = html.indexOf(markerStart);
  const endIdx = html.indexOf(markerEnd);

  if (startIdx === -1 || endIdx === -1) {
    throw new Error("Marcatori DEFAULT_EDITION non trovati in index.html");
  }

  html =
    html.slice(0, startIdx + markerStart.length) +
    JSON.stringify(parsed, null, 2) +
    html.slice(endIdx);

  fs.writeFileSync("index.html", html, "utf8");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
ricevuta dal modello "${modelName}" al tentativo ${attempt}.`);
        return data;
      }

      const message = data.error?.message || "Errore durante la chiamata a Gemini API";
      lastError = new Error(message);

      const isTemporaryLoad =
        res.status === 503 ||
        res.status === 429 ||
        /high demand|overloaded|try again later|temporarily/i.test(message);

      if (isTemporaryLoad) {
        const waitMs = attempt * 15000;
        console.warn(`[${modelName}] Tentativo ${attempt}/${retriesPerModel} in sovraccarico (${message}). Attesa ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }

      break;
    }
  }

  throw lastError || new Error("Tutti i tentativi verso Gemini API sono falliti.");
}

async function run() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY non impostata nei Secrets.");
  }

  const nowIt = new Date().toLocaleDateString("it-IT", {
    timeZone: "Europe/Rome",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });
  const dateString = nowIt.charAt(0).toUpperCase() + nowIt.slice(1);

  const sourcesContext = await collectAllSources();

  const prompt = `Sei il direttore del quotidiano italiano "Clark Today". Prepara un'edizione giornaliera completa, precisa e aggiornata alla data odierna: ${dateString}.
Usa le fonti raccolte qui sotto per ciascuna sezione richiesta:
- Notizie generaliste ed editoriali (politica, geopolitica, cronaca, economia): basati su ANSA, Il Fatto Quotidiano e Corriere della Sera (e relative alternative).
- Risultati del giorno prima ("sportResults"): basati su OA Sport o fonti sportive alternative, privilegiando i risultati/eventi della giornata precedente rispetto a ${dateString}.
- Programmazione eventi sportivi TV di oggi ("sportTv"): estrai dagli estratti di guida TV sportiva gli eventi con orario, disciplina/evento e canale/emittente reale. Se per un evento l'orario o il canale non è esplicitamente presente nel testo estratto, scrivi "Da verificare" invece di inventarlo.
- Cronache locali ed eventi ("eventsMilan" ed "eventsCalabria"): basati sulle fonti di Milano/Navigli e Calabria, evitando date passate.
- Meteo ("almanac.weather"): basati sui dati meteo forniti per Lombardia e Calabria.
- Musica ("music"): mostra ESCLUSIVAMENTE **singoli** (canzoni/tracce singole con titolo del singolo e artista), MAI album, dischi, colonne sonore intere o compilation. In "currentTop10" inserisci 10 singoli attuali dalle classifiche dei singoli raccolte; in "decades" (10, 20 e 30 anni fa) inserisci singoli iconici o di classifica dei rispettivi anni.

Regole di precisione:
- Non inventare MAI orari TV o punteggi non presenti nelle fonti.
- Restituisci SOLO un oggetto JSON valido (senza markdown \`\`\`json) con questa esatta struttura:

{
  "dateString": "${dateString}",
  "editionNumber": "Edizione Quotidiana Autonoma",
  "price": "Edizione Digitale Quotidiana",
  "frontPage": { "kicker": "...", "headline": "...", "deck": "...", "leadSummary": "...", "teasers": [{"page":2,"section":"...","title":"...","text":"..."}] },
  "politics": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "positions": [{"side":"...","stance":"..."}], "objectiveVerdict": "..." },
  "geopolitics": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "historicalContext": "...", "futureOutlook": "..." },
  "crime": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "timeline": ["...","...","..."], "judicialStatus": "..." },
  "economy": { "headline": "...", "deck": "...", "metrics": [{"label":"...","value":"...","delta":"..."}], "editorial": ["...","...","..."], "investmentThesis": "..." },
  "sportResults": { "dateRef": "...", "disciplines": [{"name":"...","detail":"..."}] },
  "sportTv": { "sourceNote": "...", "events": [{"time":"...","sport":"...","event":"...","channel":"..."}] },
  "eventsMilan": { "area": "...", "items": [{"type":"...","title":"...","detail":"..."}] },
  "eventsCalabria": { "area": "...", "items": [{"type":"...","title":"...","detail":"..."}] },
  "almanac": { "saint": {"name":"...","description":"..."}, "weather": {"lombardy":"...","calabria":"..."}, "horoscope": [{"sign":"...","text":"..."}] },
  "music": { "currentLabel": "...", "currentTop10": ["1. ..."], "decades": [{"year":"10 Anni Fa","songs":["1. ..."]},{"year":"20 Anni Fa","songs":["1. ..."]},{"year":"30 Anni Fa","songs":["1. ..."]}] }
}

FONTI RACCOLTE OGGI:
${sourcesContext}`;

  const data = await callGeminiWithRetry(["gemini-3.8-flash", "gemini-3.6-flash"], prompt, process.env.GEMINI_API_KEY, 2);

  const rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  const match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error("Il modello non ha restituito un JSON valido.");
  }

  const parsed = JSON.parse(match[0]);
  let html = fs.readFileSync("index.html", "utf8");
  const markerStart = "const DEFAULT_EDITION = ";
  const markerEnd = ";\n\n    const PAGE_NAMES = ";
  const startIdx = html.indexOf(markerStart);
  const endIdx = html.indexOf(markerEnd);

  if (startIdx === -1 || endIdx === -1) {
    throw new Error("Marcatori DEFAULT_EDITION non trovati in index.html");
  }

  html =
    html.slice(0, startIdx + markerStart.length) +
    JSON.stringify(parsed, null, 2) +
    html.slice(endIdx);

  fs.writeFileSync("index.html", html, "utf8");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
n riporta palinsesti o orari certi, ricava gli eventi sportivi/televisivi salienti dalle fonti disponibili indicando esplicitamente "Orario da verificare su palinsesto" dove non è riportato.
- Cronache locali ed eventi ("eventsMilan" ed "eventsCalabria"): basati sulle fonti locali di Milano/Navigli e Calabria fornite, evitando date già passate e valorizzando iniziative o temi attuali.
- Meteo ("almanac.weather"): basati sui dati meteo forniti per Lombardia e Calabria.
- Musica ("music"): basati su Hit Parade Italia o sulle fonti musicali fornite per i brani attuali, completando con coerenza i riferimenti decennali (10, 20 e 30 anni fa).

Regole di affidabilità:
- Non inventare MAI orari precisi o punteggi non presenti nelle fonti: se mancano, segnalalo chiaramente invece di fare congetture.
- Mantieni sempre tutte le sezioni valorizzate così che il giornale risulti completo anche se una fonte è parziale.
- Restituisci SOLO un oggetto JSON valido (senza markdown \`\`\`json) con questa esatta struttura:

{
  "dateString": "${dateString}",
  "editionNumber": "Edizione Quotidiana Autonoma",
  "price": "Edizione Digitale Quotidiana",
  "frontPage": { "kicker": "...", "headline": "...", "deck": "...", "leadSummary": "...", "teasers": [{"page":2,"section":"...","title":"...","text":"..."}] },
  "politics": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "positions": [{"side":"...","stance":"..."}], "objectiveVerdict": "..." },
  "geopolitics": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "historicalContext": "...", "futureOutlook": "..." },
  "crime": { "headline": "...", "deck": "...", "editorial": ["...","...","..."], "timeline": ["...","...","..."], "judicialStatus": "..." },
  "economy": { "headline": "...", "deck": "...", "metrics": [{"label":"...","value":"...","delta":"..."}], "editorial": ["...","...","..."], "investmentThesis": "..." },
  "sportResults": { "dateRef": "...", "disciplines": [{"name":"...","detail":"..."}] },
  "sportTv": { "sourceNote": "...", "events": [{"time":"...","sport":"...","event":"...","channel":"..."}] },
  "eventsMilan": { "area": "...", "items": [{"type":"...","title":"...","detail":"..."}] },
  "eventsCalabria": { "area": "...", "items": [{"type":"...","title":"...","detail":"..."}] },
  "almanac": { "saint": {"name":"...","description":"..."}, "weather": {"lombardy":"...","calabria":"..."}, "horoscope": [{"sign":"...","text":"..."}] },
  "music": { "currentLabel": "...", "currentTop10": ["1. ..."], "decades": [{"year":"10 Anni Fa","songs":["1. ..."]},{"year":"20 Anni Fa","songs":["1. ..."]},{"year":"30 Anni Fa","songs":["1. ..."]}] }
}

FONTI E ALTERNATIVE RACCOLTE OGGI:
${sourcesContext}`;

  const data = await callGeminiWithRetry(["gemini-3.8-flash", "gemini-3.6-flash"], prompt, process.env.GEMINI_API_KEY, 2);

  const rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  const match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error("Il modello non ha restituito un JSON valido.");
  }

  const parsed = JSON.parse(match[0]);
  let html = fs.readFileSync("index.html", "utf8");
  const markerStart = "const DEFAULT_EDITION = ";
  const markerEnd = ";\n\n    const PAGE_NAMES = ";
  const startIdx = html.indexOf(markerStart);
  const endIdx = html.indexOf(markerEnd);

  if (startIdx === -1 || endIdx === -1) {
    throw new Error("Marcatori DEFAULT_EDITION non trovati in index.html");
  }

  html =
    html.slice(0, startIdx + markerStart.length) +
    JSON.stringify(parsed, null, 2) +
    html.slice(endIdx);

  fs.writeFileSync("index.html", html, "utf8");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
