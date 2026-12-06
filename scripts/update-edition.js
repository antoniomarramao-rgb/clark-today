const fs = require("fs");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callGeminiWithRetry(modelName, prompt, apiKey, maxRetries = 3) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }]
      })
    });

    const data = await res.json();
    if (res.ok) {
      return data;
    }

    const message = data.error?.message || "Errore durante la chiamata a Gemini API";
    const isTemporaryLoad =
      res.status === 503 ||
      res.status === 429 ||
      /high demand|overloaded|try again later|temporarily/i.test(message);

    if (isTemporaryLoad && attempt < maxRetries) {
      const waitMs = attempt * 6000;
      console.warn(`Tentativo ${attempt}/${maxRetries} fallito (${message}). Nuovo tentativo tra ${waitMs / 1000}s...`);
      await sleep(waitMs);
      continue;
    }

    throw new Error(message);
  }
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

  const prompt = `Sei il direttore del quotidiano italiano "Clark Today". Prepara un'edizione giornaliera completa, coerente e aggiornata alla data odierna: ${dateString}.
Regole obbligatorie sugli eventi ("eventsMilan" ed "eventsCalabria"):
- Proponi ESCLUSIVAMENTE eventi, iniziative, mercatini, mostre, concerti, rassegne o appuntamenti collocati nella data odierna (${dateString}) o nei giorni immediatamente successivi (es. ponte dell'Immacolata e festività di dicembre).
- NON citare MAI eventi già conclusi, vecchi o con date passate rispetto a ${dateString}.
- Se un evento ha un periodo o una data specifica, indica chiaramente la data o il periodo corrente/imminente senza inventare orari certi non verificabili.

Includi notizie, risultati sportivi del giorno precedente, programmi TV sportivi di oggi, eventi a Milano/hinterland e in Calabria, meteo su Lombardia e Calabria, santo del giorno, oroscopo e classifiche musicali.
Restituisci SOLO un oggetto JSON valido (senza markdown \`\`\`json) con questa esatta struttura:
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
}`;

  const data = await callGeminiWithRetry("gemini-3.8-flash", prompt, process.env.GEMINI_API_KEY, 3);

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
