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

function parseRssItems(xmlText, limit = 6) {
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

    const title = cleanText(t?.[1] || "");
    const desc = cleanText(d?.[1] || "").slice(0, 180);
    const pubDate = cleanText(p?.[1] || "");
    if (title) items.push({ title, desc, pubDate });
  }
  return items;
}

async function fetchSafe(label, url, timeoutMs = 9000) {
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
    console.warn("[" + label + "] " + e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getRss(label, urls, limit = 6) {
  for (const u of urls) {
    const raw = await fetchSafe(label, u);
    if (raw) {
      const list = parseRssItems(raw, limit);
      if (list.length > 0) {
        console.log("[" + label + "] " + list.length + " voci");
        return list
          .map(
            (it, idx) =>
              idx + 1 + ". [" + (it.pubDate || "recente") + "] " + it.title + (it.desc ? " - " + it.desc : "")
          )
          .join("\n");
      }
    }
  }
  return "Feed RSS non disponibile.";
}

function getSportTvLines(html) {
  const txt = cleanText(html);
  const m = txt.match(/(?:^|\s)([01]?\d|2[0-3]):[0-5]\d\b[^0-9]{10,140}/g) || [];
  const uniq = [...new Set(m.map((x) => x.trim()))].slice(0, 35);
  return uniq.length >= 5 ? uniq.join("\n") : txt.slice(0, 1800);
}

async function getSportTv() {
  const urls = ["https://guidatv.quotidiano.net/sport/oggi/", "https://www.simonesalvador.it/"];
  for (const u of urls) {
    const raw = await fetchSafe("Sport TV", u);
    if (raw) {
      const out = getSportTvLines(raw);
      if (out.length > 100) {
        console.log("[Sport TV] OK da " + u);
        return "[Fonte: " + u + "]\n" + out;
      }
    }
  }
  return "Palinsesto TV sportivo non disponibile.";
}

function getSinglesLines(html) {
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const cleanRows = rows
    .map((r) => cleanText(r))
    .filter((t) => t.length > 8 && t.length < 180)
    .slice(0, 35);
  return cleanRows.length >= 5 ? cleanRows.join("\n") : cleanText(html).slice(0, 1800);
}

async function getSingles() {
  const srcs = [
    { name: "Billboard Singoli", url: "https://charts.billboard.it/" },
    { name: "Kworb iTunes Singoli", url: "https://kworb.net/charts/itunes/it.html" },
    { name: "Hit Parade Italia", url: "https://www.hitparadeitalia.it/" }
  ];
  const parts = [];
  for (const s of srcs) {
    const raw = await fetchSafe(s.name, s.url);
    if (raw) {
      const snip = getSinglesLines(raw);
      if (snip.length > 80) {
        console.log("[" + s.name + "] OK");
        parts.push("[" + s.name + "]\n" + snip);
      }
    }
  }
  return parts.length > 0 ? parts.join("\n\n") : "Classifiche singoli non disponibili.";
}

async function getWeather() {
  const ilMeteoRaw = await fetchSafe("iLMeteo", "https://www.ilmeteo.it/meteo/Milano");
  const ilMeteoTxt = ilMeteoRaw ? cleanText(ilMeteoRaw).slice(0, 900) : "n/d";

  const omUrl =
    "https://api.open-meteo.com/v1/forecast?latitude=45.4642,38.1113&longitude=9.1900,15.6473&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Europe/Rome";
  const omRaw = await fetchSafe("Open-Meteo", omUrl);

  let omTxt = "n/d";
  if (omRaw) {
    try {
      const j = JSON.parse(omRaw);
      const arr = Array.isArray(j) ? j : [j];
      const names = ["Milano", "Reggio Calabria"];
      omTxt = arr
        .map((loc, i) => {
          const c = loc.current?.temperature_2m ?? "n/d";
          const hi = loc.daily?.temperature_2m_max?.[0] ?? "n/d";
          const lo = loc.daily?.temperature_2m_min?.[0] ?? "n/d";
          const pr = loc.daily?.precipitation_probability_max?.[0] ?? "n/d";
          return (names[i] || "Area") + ": " + c + "C (min " + lo + "C / max " + hi + "C, pioggia " + pr + "%)";
        })
        .join(" | ");
    } catch {
      omTxt = "errore dati";
    }
  }
  return "Open-Meteo: " + omTxt + "\niLMeteo: " + ilMeteoTxt;
}

async function collectSources() {
  const [
    generalNews,
    politicsNews,
    worldEconNews,
    sportPrevDay,
    sportTv,
    milanLocal,
    calabriaLocal,
    weather,
    singles
  ] = await Promise.all([
    getRss(
      "ANSA",
      [
        "https://www.ansa.it/sito/notizie/cronaca/cronaca_rss.xml",
        "https://www.ansa.it/sito/ansait_rss.xml",
        "https://www.rainews.it/rss/togg"
      ],
      6
    ),
    getRss(
      "Fatto Quotidiano",
      [
        "https://www.ilfattoquotidiano.it/feed/",
        "https://www.ansa.it/sito/notizie/politica/politica_rss.xml"
      ],
      6
    ),
    getRss(
      "Corriere",
      [
        "https://xml2.corriereobjects.it/rss/homepage.xml",
        "https://www.ansa.it/sito/notizie/mondo/mondo_rss.xml",
        "https://www.ansa.it/sito/notizie/economia/economia_rss.xml"
      ],
      6
    ),
    getRss(
      "OA Sport",
      [
        "https://www.oasport.it/feed/",
        "https://www.oasport.it/category/sport/feed/",
        "https://www.ansa.it/sito/notizie/sport/sport_rss.xml"
      ],
      8
    ),
    getSportTv(),
    getRss(
      "Giornale dei Navigli",
      [
        "https://giornaledeinavigli.it/feed/",
        "https://www.ansa.it/lombardia/notizie/lombardia_rss.xml"
      ],
      6
    ),
    getRss(
      "Quotidiano Calabria",
      [
        "https://www.quotidianodelsud.it/calabria/feed/",
        "https://www.ansa.it/calabria/notizie/calabria_rss.xml"
      ],
      6
    ),
    getWeather(),
    getSingles()
  ]);

  return [
    "### Notizie Generaliste\n" + generalNews,
    "### Approfondimenti e Politica\n" + politicsNews,
    "### Corriere e Scenari\n" + worldEconNews,
    "### Risultati Giorno Precedente\n" + sportPrevDay,
    "### Programmazione TV Sportiva\n" + sportTv,
    "### Eventi e Cronache Milano/Navigli\n" + milanLocal,
    "### Eventi e Cronache Calabria\n" + calabriaLocal,
    "### Meteo Lombardia e Calabria\n" + weather,
    "### Classifiche Singoli\n" + singles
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
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
      });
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
    }
  }
  throw lastErr;
}

function makePrompt(dateString, sourcesContext) {
  const schema = [
    "{",
    '  "dateString": "' + dateString + '",',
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
    'Sei il direttore di "Clark Today". Prepara l\'edizione aggiornata a: ' + dateString + ".",
    "Usa le fonti raccolte in fondo per ciascuna sezione:",
    "- Notizie ed editoriali: basati su ANSA, Fatto Quotidiano e Corriere (e alternative).",
    '- Risultati del giorno prima ("sportResults"): basati su OA Sport o alternative, privilegiando la giornata precedente a ' + dateString + ".",
    '- Programmazione TV sportiva di oggi ("sportTv"): estrai orari, eventi e canali presenti; se mancano, scrivi "Da verificare" senza inventare.',
    "- Eventi/cronache su Milano/Navigli e Calabria: basati sulle fonti locali e alternative, evitando date passate.",
    '- Meteo ("almanac.weather"): basati sui dati meteo forniti per Lombardia e Calabria.',
    '- Musica ("music"): mostra SOLO singoli (titolo singolo + artista), MAI album o compilation. In "currentTop10" metti 10 singoli attuali; nei decenni (10, 20 e 30 anni fa) metti singoli iconici di quegli anni.',
    "",
    "Non inventare orari TV o punteggi non presenti nelle fonti.",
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
  const data = await callGemini(["gemini-3.8-flash", "gemini-3.6-flash"], prompt, process.env.GEMINI_API_KEY, 2);

  const rawText = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  const match = rawText.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error("JSON non valido dal modello.");
  }

  const parsed = JSON.parse(match[0]);
  let html = fs.readFileSync("index.html", "utf8");
  const markerStart = "const DEFAULT_EDITION = ";
  const markerEnd = ";\n\n    const PAGE_NAMES = ";
  const startIdx = html.indexOf(markerStart);
  const endIdx = html.indexOf(markerEnd);
  if (startIdx === -1 || endIdx === -1) {
    throw new Error("Marcatori non trovati in index.html");
  }

  html = html.slice(0, startIdx + markerStart.length) + JSON.stringify(parsed, null, 2) + html.slice(endIdx);
  fs.writeFileSync("index.html", html, "utf8");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
e}] Picco carico (${message}). Attesa ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }

      break;
    }
  }

  throw lastError || new Error("Tutti i tentativi Gemini sono falliti.");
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
    `Sei il direttore di "Clark Today". Prepara l'edizione aggiornata a: ${dateString}.`,
    "Usa le fonti raccolte in fondo per ciascuna sezione:",
    "- Notizie ed editoriali: basati su ANSA, Fatto Quotidiano e Corriere (e alternative).",
    `- Risultati del giorno prima ("sportResults"): basati su OA Sport o alternative, privilegiando la giornata precedente a ${dateString}.`,
    '- Programmazione TV sportiva di oggi ("sportTv"): estrai orari, eventi e canali presenti; se mancano, scrivi "Da verificare" senza inventare.',
    '- Eventi/cronache su Milano/Navigli e Calabria: basati sulle fonti locali e alternative, evitando date passate.',
    '- Meteo ("almanac.weather"): basati sui dati meteo forniti per Lombardia e Calabria.',
    '- Musica ("music"): mostra SOLO singoli (titolo singolo + artista), MAI album o compilation. In "currentTop10" metti 10 singoli attuali; nei decenni (10, 20 e 30 anni fa) metti singoli iconici di quegli anni.',
    "",
    "Non inventare orari TV o punteggi non presenti nelle fonti.",
    "Restituisci SOLO JSON valido (senza ```json) con questa struttura:",
    "",
    schemaExample,
    "",
    "FONTI RACCOLTE:",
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

  const data = await callGeminiWithRetry(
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
 chiamata a Gemini API";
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
