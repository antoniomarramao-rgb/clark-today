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

function parseRssEntries(xmlText, limit = 7) {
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
    const desc = cleanText(d?.[1] || "").slice(0, 140);
    const pubDate = cleanText(p?.[1] || "");
    if (title) items.push({ title, desc, pubDate });
  }
  return items;
}

async function fetchSafe(label, url, timeoutMs = 6500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ClarkTodayBot/1.0)",
        "Accept": "application/json,text/html,application/xml;q=0.9,*/*;q=0.8",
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

async function getRss(label, urls, limit = 6) {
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
    if (line.length < 10 || line.length > 190) continue;
    if (/\b([01]?\d|2[0-3])[:.][0-5]\d\b/.test(line)) {
      lines.push(line);
    }
  }

  const uniq = [...new Set(lines)].slice(0, 40);
  if (uniq.length >= 4) return uniq.join("\n").slice(0, 1600);

  const txt = cleanText(withoutScripts);
  const timeMatches = txt.match(/(?:^|\s)([01]?\d|2[0-3])[:.][0-5]\d\b[^0-9]{6,150}/g) || [];
  const uniqFallback = [...new Set(timeMatches.map((x) => x.trim()))].slice(0, 35);
  return uniqFallback.length >= 4 ? uniqFallback.join("\n").slice(0, 1600) : txt.slice(0, 1400);
}

async function getSportTvSources() {
  const candidates = [
    { label: "Simone Salvador TV Oggi", url: "https://simonesalvador.it/sport-in-tv-oggi" },
    { label: "OA Sport Tag TV", url: "https://www.oasport.it/tag/sport-in-tv-oggi/" }
  ];

  const out = [];
  for (const c of candidates) {
    const html = await fetchSafe(c.label, c.url, 6500);
    if (html) {
      const extracted = extractTvScheduleLines(html);
      if (extracted.length > 80) {
        console.log("[Sport TV] OK da " + c.label);
        out.push("[Fonte: " + c.url + "]\n" + extracted);
      }
    }
  }
  return out.length > 0 ? out.join("\n\n") : "Palinsesto TV sportivo non disponibile.";
}

function getTableLines(html, maxItems = 20) {
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const cleanRows = rows
    .map((r) => cleanText(r))
    .filter((t) => t.length > 6 && t.length < 140)
    .slice(0, maxItems);
  return cleanRows.length >= 3 ? cleanRows.join("\n").slice(0, 1000) : cleanText(html).slice(0, 900);
}

async function getMusicSources() {
  const srcs = [
    { name: "Billboard Singoli", url: "https://charts.billboard.it/" },
    { name: "Kworb iTunes Singoli", url: "https://kworb.net/charts/itunes/it.html" }
  ];
  const parts = [];
  for (const s of srcs) {
    const raw = await fetchSafe(s.name, s.url);
    if (raw) {
      const snip = getTableLines(raw, 20);
      if (snip.length > 60) {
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
    const omRaw = await fetchSafe("Open-Meteo 5gg", omUrl, 6500);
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

async function collectAllSources() {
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
    getRss("Politica", ["https://www.ansa.it/sito/notizie/politica/politica_rss.xml", "https://www.ilfattoquotidiano.it/feed/"], 6),
    getRss("Geopolitica", ["https://www.ansa.it/sito/notizie/mondo/mondo_rss.xml", "https://xml2.corriereobjects.it/rss/esteri.xml"], 6),
    getRss("Cronaca", ["https://www.ansa.it/sito/notizie/cronaca/cronaca_rss.xml", "https://www.rainews.it/rss/togg"], 6),
    getRss("Economia", ["https://www.ansa.it/sito/notizie/economia/economia_rss.xml", "https://xml2.corriereobjects.it/rss/economia.xml"], 6),
    getRss("Sport", ["https://www.oasport.it/feed/", "https://www.ansa.it/sito/notizie/sport/sport_rss.xml"], 12),
    getSportTvSources(),
    getRss("Calabria", ["https://www.ansa.it/calabria/notizie/calabria_rss.xml", "https://www.lacnews24.it/feed/"], 6),
    getRss("Sud-Ovest MI", ["https://giornaledeinavigli.it/feed/", "https://www.ansa.it/lombardia/notizie/lombardia_rss.xml"], 6),
    getRss("Cinema & TV", ["https://www.ansa.it/sito/notizie/cultura/cinema/cinema_rss.xml", "https://www.badtaste.it/feed/"], 6),
    getMusicSources(),
    getWeatherMultiDay()
  ]);

  return {
    part1Context: [
      "### Politica\n" + politicsFeed,
      "### Geopolitica\n" + geopoliticsFeed,
      "### Cronaca\n" + crimeFeed,
      "### Finanza e Asset\n" + economyFeed
    ].join("\n\n"),
    part2Context: [
      "### Risultati Sportivi\n" + sportResultsFeed,
      "### Programmazione TV Sportiva\n" + sportTvFeed,
      "### Calabria\n" + calabriaFeed,
      "### Sud-Ovest Milanese\n" + southWestMilanFeed,
      "### Cinema e Serie TV\n" + cinemaStreamingFeed,
      "### Musica\n" + musicFeed,
      "### Meteo\n" + weatherFeed
    ].join("\n\n")
  };
}

async function requestGemini(model, prompt, apiKey, useSearch) {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    model +
    ":generateContent?key=" +
    encodeURIComponent(apiKey);

  const body = {
    contents: [{ parts: [{ text: prompt }] }]
  };
  if (useSearch) {
    body.tools = [{ google_search: {} }];
  } else {
    body.generationConfig = { responseMimeType: "application/json" };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 75000);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    const data = await res.json();
    if (res.ok) {
      return { ok: true, data };
    }
    const msg = data.error?.message || "Errore API";
    const isQuota =
      res.status === 429 ||
      /exceeded your current quota|quota|billing|rate limit/i.test(msg);
    const isBusy =
      res.status === 503 ||
      /high demand|overloaded|try again later|temporarily/i.test(msg);
    return { ok: false, isQuota, isBusy, error: new Error(msg) };
  } catch (err) {
    clearTimeout(timeoutId);
    const reason = err.name === "AbortError" ? "timeout 75s" : (err.cause?.code || err.message);
    return { ok: false, isQuota: false, isBusy: true, error: new Error(reason) };
  }
}

async function callGeminiSmart(models, prompt, apiKey) {
  let lastErr = new Error("Errore Gemini API");
  let quotaExhaustedWithSearch = false;

  // 1) Tentativo con Google Search grounding
  for (const model of models) {
    const attempt = await requestGemini(model, prompt, apiKey, true);
    if (attempt.ok) {
      console.log("OK (con Google Search) da " + model);
      return attempt.data;
    }
    lastErr = attempt.error;
    console.warn("[" + model + " + Search] " + attempt.error.message);
    if (attempt.isQuota) {
      quotaExhaustedWithSearch = true;
      break;
    }
    if (attempt.isBusy) {
      await sleep(3000);
    }
  }

  // 2) Fallback senza Google Search (usa solo fonti raccolte + generazione)
  console.warn(
    quotaExhaustedWithSearch
      ? "Quota Google Search esaurita: proseguo senza Search sulle fonti raccolte."
      : "Ricerca web non disponibile al momento: proseguo sulle fonti raccolte."
  );

  for (const model of models) {
    const attempt = await requestGemini(model, prompt, apiKey, false);
    if (attempt.ok) {
      console.log("OK (senza Search) da " + model);
      return attempt.data;
    }
    lastErr = attempt.error;
    console.warn("[" + model + "] " + attempt.error.message);
    if (attempt.isQuota) {
      break;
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

function makePart1Prompt(dateString, part1Context) {
  const schema = [
    "{",
    '  "frontPage": { "kicker": "...", "headline": "...", "deck": "...", "leadSummary": "...", "headlinesIndex": [{"page":2,"section":"...","title":"...","summary":"..."}] },',
    '  "politics": { "page2Articles": [{"title":"...","deck":"...","body":["..."]}], "page3Articles": [{"title":"...","deck":"...","body":["..."]}], "partiesAnalysis": [{"partyOrSide":"...","analysis":"..."}], "pollsOverview": "..." },',
    '  "geopolitics": { "page4Articles": [{"title":"...","deck":"...","causes":"...","currentEvents":"...","outlook":"..."}], "page5Articles": [{"title":"...","deck":"...","causes":"...","currentEvents":"...","outlook":"..."}] },',
    '  "crime": { "page6Articles": [{"title":"...","deck":"...","body":["..."],"investigationStatus":"..."}], "page7Articles": [{"title":"...","deck":"...","body":["..."],"investigationStatus":"..."}] },',
    '  "finance": { "assetsOverview": [{"category":"Borse | ETF | Valute | Cripto | Materie Prime | Investimenti","status":"...","delta":"...","note":"..."}], "page8Analysis": ["..."], "page9Analysis": ["..."], "spotlightAsset": {"name":"...","whyPerformant":"...","keyRisks":"..."} }',
    "}"
  ].join("\n");

  return [
    'Sei il direttore di "Clark Today" (Parte 1: Pagine 1-9) per il giorno: ' + dateString + ".",
    "Usa le fonti qui sotto e, se disponibile, la ricerca web per completare sondaggi, asset e analisi. Sii chiaro e sintetico.",
    "Restituisci SOLO JSON valido con questa struttura:",
    schema,
    "",
    "FONTI PARTE 1:",
    part1Context
  ].join("\n");
}

function makePart2Prompt(dateString, part2Context) {
  const schema = [
    "{",
    '  "sports": { "yesterdayDateRef": "...", "yesterdayResultsTable": [{"sport":"...","eventMatch":"...","result":"...","status":"Finale"}], "tvDateRef": "...", "tvScheduleTable": [{"time":"...","sport":"...","event":"...","channel":"..."}] },',
    '  "calabria": { "page12News": [{"title":"...","detail":"..."}], "page13Events": [{"title":"...","kind":"Gratuito | A pagamento","whenWhere":"...","detail":"..."}] },',
    '  "milanSouthWest": { "page14SouthWestNews": [{"title":"...","detail":"..."}], "page15Events": [{"area":"Sud-Ovest / Milano / Hinterland","title":"...","kind":"Gratuito | A pagamento","whenWhere":"...","detail":"..."}] },',
    '  "screen": { "page16Releases": [{"title":"...","format":"Film | Serie TV","platformOrCinema":"...","releaseDate":"...","reviewVerdict":"..."}], "page17Releases": [{"title":"...","format":"Film | Serie TV","platformOrCinema":"...","releaseDate":"...","reviewVerdict":"..."}] },',
    '  "music": { "top20Italian": ["1. ..."], "chart10YearsAgo": ["1. ..."], "chart20YearsAgo": ["1. ..."], "chart30YearsAgo": ["1. ..."] },',
    '  "almanac": { "saintOfDay": {"name":"...","note":"..."}, "weather": {"todayLombardy":"...","todayCalabria":"...","nextDays":"..."}, "horoscope": [{"sign":"...","score":".../10","text":"..."}] }',
    "}"
  ].join("\n");

  return [
    'Sei il direttore di "Clark Today" (Parte 2: Pagine 10-19) per il giorno: ' + dateString + ".",
    "Usa le fonti qui sotto e, se disponibile, la ricerca web per risultati sportivi, palinsesto TV, eventi Calabria/Milano, uscite cinema/serie TV, classifiche e almanacco.",
    "Restituisci SOLO JSON valido con questa struttura:",
    schema,
    "",
    "FONTI PARTE 2:",
    part2Context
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

  const { part1Context, part2Context } = await collectAllSources();
  const models = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"];

  const res1 = await callGeminiSmart(models, makePart1Prompt(dateString, part1Context), process.env.GEMINI_API_KEY);
  const part1 = extractJsonObject(res1);

  const res2 = await callGeminiSmart(models, makePart2Prompt(dateString, part2Context), process.env.GEMINI_API_KEY);
  const part2 = extractJsonObject(res2);

  const fullEdition = {
    dateString,
    editionNumber: "Edizione 19 Pagine",
    price: "Edizione Digitale Quotidiana",
    ...part1,
    ...part2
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
  console.log("index.html aggiornato con successo (19 pagine).");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
      
