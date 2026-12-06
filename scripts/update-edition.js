const fs = require("fs");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cleanXmlText(str = "") {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRssItems(xmlText, limit = 7) {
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

    const title = cleanXmlText(titleMatch?.[1] || "");
    const description = cleanXmlText(descMatch?.[1] || "").slice(0, 200);
    const pubDate = cleanXmlText(dateMatch?.[1] || "");

    if (title) {
      items.push({ title, description, pubDate });
    }
  }
  return items;
}

async function fetchSingleFeed(name, url, limit = 7) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ClarkTodayBot/1.0)"
      }
    });
    if (!res.ok) {
      console.warn(`Feed RSS "${name}" non disponibile (HTTP ${res.status})`);
      return [];
    }
    const xml = await res.text();
    const parsed = parseRssItems(xml, limit);
    console.log(`Feed RSS "${name}": recuperati ${parsed.length} elementi.`);
    return parsed;
  } catch (err) {
    console.warn(`Feed RSS "${name}" in timeout/errore: ${err.message}`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function collectRssContext() {
  const feeds = [
    { key: "italia", name: "ANSA Cronaca/Italia", url: "https://www.ansa.it/sito/notizie/cronaca/cronaca_rss.xml", limit: 7 },
    { key: "mondo", name: "ANSA Mondo", url: "https://www.ansa.it/sito/notizie/mondo/mondo_rss.xml", limit: 6 },
    { key: "economia", name: "ANSA Economia", url: "https://www.ansa.it/sito/notizie/economia/economia_rss.xml", limit: 6 },
    { key: "sport", name: "ANSA Sport", url: "https://www.ansa.it/sito/notizie/sport/sport_rss.xml", limit: 7 },
    { key: "lombardia", name: "ANSA Lombardia", url: "https://www.ansa.it/lombardia/notizie/lombardia_rss.xml", limit: 7 },
    { key: "calabria", name: "ANSA Calabria", url: "https://www.ansa.it/calabria/notizie/calabria_rss.xml", limit: 7 }
  ];

  const results = await Promise.all(
    feeds.map(async (f) => ({
      key: f.key,
      name: f.name,
      items: await fetchSingleFeed(f.name, f.url, f.limit)
    }))
  );

  return results
    .map((section) => {
      if (!section.items.length) return `### ${section.name}\nNessun elemento recente disponibile.`;
      const lines = section.items.map(
        (it, idx) => `${idx + 1}. [${it.pubDate || "recente"}] ${it.title}${it.description ? ` — ${it.description}` : ""}`
      );
      return `### ${section.name}\n${lines.join("\n")}`;
    })
    .join("\n\n");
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

  const rssDigest = await collectRssContext();

  const prompt = `Sei il direttore del quotidiano italiano "Clark Today". Prepara un'edizione giornaliera completa, coerente e aggiornata alla data odierna: ${dateString}.
Usa come base informativa prioritaria i feed RSS qui sotto per notizie, economia, sport ed eventi/fatti locali su Lombardia e Calabria.

Regole fondamentali:
- Non inventare fatti o eventi passati come se fossero nuovi se non coerenti con ${dateString}.
- Per "eventsMilan" ed "eventsCalabria", valorizza iniziative, appuntamenti, manifestazioni o spunti territoriali coerenti con la stagione e con i feed locali, evitando date già trascorse.
- Per "sportResults" e "sportTv", basati sui risultati recenti dei feed sportivi e indica chiaramente che gli orari TV vanno verificati sui palinsesti ufficiali se non espressamente riportati.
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

FONDI RSS RACCOLTI OGGI:
${rssDigest}`;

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
