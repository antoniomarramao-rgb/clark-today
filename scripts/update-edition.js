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
    const desc = cleanText(d?.[1] || "").slice(0, 200);
    const pubDate = cleanText(p?.[1] || "");
    const link = cleanText(l?.[1] || "");
    if (title) items.push({ title, desc, pubDate, link });
  }
  return items;
}

async function fetchSafe(label, url, timeoutMs = 7000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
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

function extractFullTvSchedule(html) {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");

  const chunkMatches = withoutScripts.match(/<(?:tr|li|p|div)[^>]*>[\s\S]*?<\/(?:tr|li|p|div)>/gi) || [];
  const structuredLines = [];

  for (const ch of chunkMatches) {
    const line = cleanText(ch);
    if (line.length < 10 || line.length > 220) continue;
    if (/\b([01]?\d|2[0-3])[:.][0-5]\d\b/.test(line)) {
      structuredLines.push(line);
    }
  }

  const uniqStructured = [...new Set(structuredLines)].slice(0, 120);
  if (uniqStructured.length >= 6) {
    return uniqStructured.join("\n");
  }

  const txt = cleanText(withoutScripts);
  const timeMatches =
    txt.match(/(?:^|\s)([01]?\d|2[0-3])[:.][0-5]\d\b[^0-9]{6,180}/g) || [];
  const uniq = [...new Set(timeMatches.map((x) => x.trim()))].slice(0, 100);
  return uniq.length >= 6 ? uniq.join("\n") : txt.slice(0, 4500);
}

async function getSportTvFull() {
  const directPages = [
    { label: "Simone Salvador TV Oggi", url: "https://simonesalvador.it/sport-in-tv-oggi" },
    { label: "OA Sport Tag TV", url: "https://www.oasport.it/tag/sport-in-tv-oggi/" },
    { label: "GuidaTV Sport Oggi", url: "https://guidatv.quotidiano.net/sport/oggi/" },
    { label: "Virgilio Sport", url: "https://www.virgilio.it/sport/" },
    { label: "Simone Salvador", url: "https://www.simonesalvador.it/" }
  ];

  const feedUrls = [
    "https://www.oasport.it/feed/",
    "https://www.oasport.it/category/sport/feed/"
  ];

  for (const fUrl of feedUrls) {
    const xml = await fetchSafe("OA Sport RSS TV", fUrl);
    if (xml) {
      const entries = parseRssEntries(xml, 30);
      const tvEntry = entries.find((e) =>
        /sport-in-tv|in-tv-oggi|programmazione.*tv|tv.*oggi|diretta.*tv/i.test(
          e.link + " " + e.title
        )
      );
      if (tvEntry && tvEntry.link) {
        console.log("[Sport TV] Articolo RSS: " + tvEntry.link);
        const pageHtml = await fetchSafe("OA Sport Articolo TV", tvEntry.link, 9000);
        if (pageHtml) {
          const lines = extractFullTvSchedule(pageHtml);
          if (lines.length > 140) {
            return "[Fonte: " + tvEntry.link + "]\n" + lines;
          }
        }
      }
    }
  }

  const collected = [];
  for (const p of directPages) {
    const raw = await fetchSafe(p.label, p.url, 8000);
    if (raw) {
      const out = extractFullTvSchedule(raw);
      if (out.length > 100) {
        console.log("[Sport TV] Estratto da " + p.label);
        collected.push("[Fonte: " + p.url + "]\n" + out);
      }
    }
  }

  return collected.length > 0
    ? collected.join("\n\n")
    : "Palinsesto TV sportivo non disponibile.";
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
  try {
    const omUrl =
      "https://api.open-meteo.com/v1/forecast?latitude=45.4642,38.1113&longitude=9.1900,15.6473&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Europe/Rome";
    const omRaw = await fetchSafe("Open-Meteo", omUrl, 6000);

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
            return (
              (names[i] || "Area") +
              ": " +
              c +
              "C (min " +
              lo +
              "C / max " +
              hi +
              "C, pioggia " +
              pr +
              "%)"
            );
          })
          .join(" | ");
      } catch {
        omTxt = "errore dati";
      }
    }

    const ilMeteoRaw = await fetchSafe("iLMeteo", "https://www.ilmeteo.it/meteo/Milano", 5000);
    const ilMeteoTxt = ilMeteoRaw ? cleanText(ilMeteoRaw).slice(0, 700) : "n/d";

    return "Open-Meteo: " + omTxt + "\niLMeteo: " + ilMeteoTxt;
  } catch {
    return "Dati meteo temporaneamente non disponibili.";
  }
}

async function collectSources() {
  const [
    generalNews,
    politicsNews,
    worldEconNews,
    sportResultsFeed,
    sportTvFull,
    southWestMilanFeed,
    calabriaFeed,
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
      "OA Sport Risultati",
      [
        "https://www.oasport.it/feed/",
        "https://www.oasport.it/category/sport/feed/",
        "https://www.ansa.it/sito/notizie/sport/sport_rss.xml"
      ],
      18
    ),
    getSportTvFull(),
    getRss(
      "Giornale dei Navigli / Sud-Ovest",
      [
        "https://giornaledeinavigli.it/feed/",
        "https://www.ansa.it/lombardia/notizie/lombardia_rss.xml"
      ],
      10
    ),
    getRss(
      "LaC News24 / Calabria",
      [
        "https://www.lacnews24.it/feed/",
        "https://www.ansa.it/calabria/notizie/calabria_rss.xml"
      ],
      10
    ),
    getWeather(),
    getSingles()
  ]);

  return [
    "### Notizie Generaliste\n" + generalNews,
    "### Approfondimenti e Politica\n" + politicsNews,
    "### Corriere e Scenari\n" + worldEconNews,
    "### Risultati Giorno Precedente (Sport Vari)\n" + sportResultsFeed,
    "### Programmazione TV Sportiva Completa\n" + sportTvFull,
    "### Sud-Ovest Milanese (Giornale dei Navigli)\n" + southWestMilanFeed,
    "### Calabria (LaC News24)\n" + calabriaFeed,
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
    '  "sportYesterdayResults": { "title": "Risultati del Giorno Prima - Sport Vari", "dateRef": "...", "matches": [{"sport":"...","matchOrEvent":"...","result":"..."}] },',
    '  "sportTv": { "sourceNote": "...", "events": [{"time":"...","sport":"...","event":"...","channel":"..."}] },',
    '  "sportTvPage2": { "sourceNote": "...", "events": [{"time":"...","sport":"...","event":"...","channel":"..."}] },',
    '  "southWestMilanNews": { "area": "Sud-Ovest Milanese / Navigli", "source": "Il Giornale dei Navigli", "headline": "...", "summary": "...", "articles": [{"title":"...","detail":"..."}] },',
    '  "calabriaNews": { "area": "Calabria", "source": "LaC News24", "headline": "...", "summary": "...", "articles": [{"title":"...","detail":"..."}] },',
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
    '- Risultati del giorno prima su sport vari ("sportYesterdayResults"): elenca quanti piu risultati finali reali delle ultime 24 ore su vari sport (senza cronache o commenti lunghi), indicando disciplina, gara/evento e risultato finale.',
    '- Programmazione TV sportiva completa ("sportTv" e "sportTvPage2"): estrai dalle fonti TV raccolte gli eventi in programma oggi con orario, disciplina, evento e canale/piattaforma (usa "Da verificare" solo se il canale non e indicato nella fonte); non inventare eventi o orari. Se ci sono molti eventi, metti i primi 12-15 in "sportTv.events" e i successivi in "sportTvPage2.events", altrimenti lascia "sportTvPage2.events" vuoto [].',
    '- Sud-Ovest Milanese ("southWestMilanNews"): basati su Il Giornale dei Navigli (e alternative locali) per le notizie del Sud-Ovest milanese.',
    '- Calabria ("calabriaNews"): basati su LaC News24 (e alternative regionali) per le notizie piu importanti della Calabria.',
    "- Eventi locali su Milano e Calabria: senza date passate.",
    '- Meteo ("almanac.weather"): basati sui dati meteo forniti per Lombardia e Calabria.',
    '- Musica ("music"): mostra SOLO singoli (titolo singolo + artista), MAI album o compilation.',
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
  const afterStart = html.slice(jsonEnd);

  html =
    html.slice(0, jsonStart) +
    JSON.stringify(parsed, null, 2) +
    ";" +
    afterStart;

  fs.writeFileSync("index.html", html, "utf8");
  console.log("index.html aggiornato con successo.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
