// Node 20+, nessuna dipendenza. Genera edition.json
const fs = require('node:fs/promises');

const KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
if (!KEY) { console.error('ANTHROPIC_API_KEY mancante'); process.exit(1); }

const TZ = 'Europe/Rome';
const now = new Date();
const fmt = (d, o) => new Intl.DateTimeFormat('it-IT', { timeZone: TZ, ...o }).format(d);
const DATE_ISO = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);
const DATE_IT = fmt(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const YESTERDAY_IT = fmt(new Date(now - 864e5), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

// ---- Feed RSS (verifica gli URL: alcuni siti li cambiano; i feed non raggiungibili vengono saltati)
const C = 'https://xml2.corriereobjects.it/rss/';
const FEEDS = {
  home:     [C + 'homepage.xml', 'https://www.ilfattoquotidiano.it/feed/'],
  politica: [C + 'politica.xml', 'https://www.ilfattoquotidiano.it/politica/feed/', 'https://www.ilsole24ore.it/rss/italia--politica.xml'],
  esteri:   [C + 'esteri.xml', 'https://www.ilsole24ore.it/rss/mondo.xml', 'https://tg24.sky.it/mondo/rss'],
  cronaca:  [C + 'cronache.xml', 'https://www.ilfattoquotidiano.it/cronaca/feed/', 'https://tg24.sky.it/cronaca/rss'],
  economia: [C + 'economia.xml', 'https://www.ilsole24ore.it/rss/finanza-e-mercati.xml'],
  sport:    [C + 'sport.xml', 'https://www.oasport.it/feed/'],
  calabria: ['https://www.lacnews24.it/feed/'],
  milano:   ['https://www.ilgiornaledeinavigli.it/feed/'],
  spettacolo: [C + 'spettacoli.xml'],
};

const WEATHER = [['Milano', 45.46, 9.19], ['Catanzaro', 38.91, 16.59], ['Roma', 41.90, 12.50]];

// ---- Pagine: [sezione, compito, feed, cerca_web, colonne, parole]
const PAGES = [
  ['Prima pagina', 'Prima pagina classica: un articolo di apertura (circa 220 parole) e 10 titoli con sommario di una riga sulle notizie principali delle pagine interne, indicando "pag. N" (2-3 politica, 4-5 geopolitica, 6-7 cronaca, 8-9 finanza, 10-11 sport, 12-13 Calabria, 14-15 Milano, 16-17 spettacolo, 18 musica, 19 oroscopo e meteo).', [], false, 4, 600],
  ['Politica', 'Politica italiana: 3-4 articoli sui temi del giorno con analisi degli schieramenti (maggioranza, opposizioni, centro).', ['politica', 'home'], false, 3, 1000],
  ['Politica', 'Sondaggi: tabella con gli ultimi sondaggi per partito (istituto e data), analisi dei trend, scenari su coalizioni e legge elettorale, 2-3 articoli di approfondimento.', ['politica'], true, 3, 1000],
  ['Geopolitica', 'Geopolitica, parte 1: conflitti e crisi di sicurezza. Per ogni tema: cause, fatti correnti, prospettive.', ['esteri'], false, 3, 1000],
  ['Geopolitica', 'Geopolitica, parte 2: Stati Uniti, Cina, Europa, economia globale, rapporti di forza. Per ogni tema: cause, fatti correnti, prospettive.', ['esteri', 'economia'], false, 3, 1000],
  ['Cronaca', 'Cronaca italiana: gli eventi del giorno e i principali casi giudiziari.', ['cronaca'], false, 3, 1000],
  ['Cronaca', 'Cronaca italiana: inchieste e casi in corso, ricostruzioni, stato dei procedimenti.', ['cronaca'], false, 3, 1000],
  ['Finanza', 'Mercati: tabelle con borse (FTSE MIB, DAX, S&P 500, Nasdaq, Nikkei), valute (EUR/USD, EUR/GBP...), materie prime (petrolio, oro, gas): valore e variazione %; commento sull\'andamento.', ['economia'], true, 2, 800],
  ['Finanza', 'Cripto (Bitcoin, Ethereum), ETF principali, investimenti; un grande approfondimento su UN asset che si prospetta particolarmente performante: tesi, rischi, orizzonte (non è consulenza finanziaria).', ['economia'], true, 3, 1000],
  ['Sport', `Risultati di ieri (${YESTERDAY_IT}) in stile diretta.it: tabelle per competizione (Serie A, Serie B, coppe europee, Premier, Liga, Bundesliga, basket, tennis, volley, motori) con squadre e punteggi; poi classifiche rilevanti.`, ['sport'], true, 2, 900],
  ['Sport', `Sport in TV oggi (${DATE_IT}), stile simonesalvador.it/sport-in-tv-oggi: tabella con ora, evento, canale/piattaforma (DAZN, Sky, NOW, Rai, Mediaset, Eurosport...).`, ['sport'], true, 2, 800],
  ['Calabria', 'Notizie principali della Calabria: cronaca, politica, economia locale.', ['calabria'], false, 3, 1000],
  ['Calabria', 'Eventi in Calabria nei prossimi giorni: feste, concerti, teatro, gratuiti e a pagamento (data, luogo, prezzo), più 1-2 articoli.', ['calabria'], true, 2, 800],
  ['Milano', 'Notizie principali del sud ovest milanese (Navigli, Corsico, Buccinasco, Trezzano, Assago, Rozzano, Abbiategrasso, Magenta).', ['milano'], false, 3, 1000],
  ['Milano', 'Eventi a Milano e hinterland nei prossimi giorni: feste, concerti, teatro, gratuiti e a pagamento (data, luogo, prezzo).', ['milano'], true, 2, 800],
  ['Spettacolo', 'Film in uscita oggi e nei prossimi giorni al cinema: tabella con titolo, data, genere, voto della critica.', ['spettacolo'], true, 2, 800],
  ['Spettacolo', 'Serie TV e film in uscita su Netflix, Prime Video, Disney+, Sky/NOW, Apple TV+, con data e giudizio delle recensioni (Rotten Tomatoes, IMDb, Metacritic).', ['spettacolo'], true, 2, 800],
  ['Musica', 'Top 20 settimanale dei singoli italiani (posizione, artista, titolo) secondo hitparadaitalia.it e le top 10 di 10, 20 e 30 anni fa.', [], true, 2, 800],
  ['Oroscopo e meteo', 'Oroscopo del giorno per i 12 segni con punteggio da 1 a 5; meteo di oggi e dei prossimi giorni (Milano, Catanzaro, Roma) dai dati forniti (decodifica i codici WMO); santo del giorno con breve biografia.', [], true, 2, 800],
];

const SYSTEM = `Sei il caporedattore di un quotidiano italiano. Scrivi in italiano, con stile giornalistico sobrio.
Rielabora SEMPRE con parole tue: non copiare testi dalle fonti, nessuna citazione lunga. Indica la testata di riferimento a fine articolo tra parentesi.
Non inventare fatti, cifre, risultati o sondaggi: se un dato non è verificabile, ometti la voce o dichiaralo. Distingui fatti e analisi.
Rispondi SOLO con un oggetto JSON valido (nessun testo prima o dopo, nessun blocco di codice).`;

const SCHEMA = `Formato: {"blocks":[{"type":"article","kicker":"rubrica","title":"titolo","text":"paragrafi separati da \\n"},{"type":"table","title":"","head":["col"],"rows":[["cella"]]},{"type":"list","title":"","items":["voce"]}]}`;

// ---- utilità
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = s => (s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? clean(m[1]) : ''; };

async function readFeed(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'Mozilla/5.0 (GiornalePersonale)' } });
    if (!r.ok) throw new Error(r.status);
    const xml = await r.text();
    const host = new URL(url).hostname.replace(/^(www|xml2|tg24)\./, '');
    return [...xml.matchAll(/<(item|entry)[\s>]([\s\S]*?)<\/\1>/gi)].slice(0, 12).map(m => ({
      fonte: host, titolo: tag(m[2], 'title'), sommario: (tag(m[2], 'description') || tag(m[2], 'summary')).slice(0, 350),
      data: tag(m[2], 'pubDate') || tag(m[2], 'updated'),
    })).filter(i => i.titolo);
  } catch (e) { console.warn('Feed saltato:', url, e.message); return []; }
}

async function weatherText() {
  const out = [];
  for (const [nome, lat, lon] of WEATHER) {
    try {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Europe%2FRome&forecast_days=5`;
      const j = await (await fetch(u, { signal: AbortSignal.timeout(15000) })).json();
      out.push(nome + ': ' + JSON.stringify(j.daily));
    } catch (e) { console.warn('Meteo saltato', nome, e.message); }
  }
  return out.join('\n');
}

async function claude(prompt, search) {
  const messages = [{ role: 'user', content: prompt }];
  const body = { model: MODEL, max_tokens: 12000, system: SYSTEM };
  if (search) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }];
  for (let i = 0; i < 4; i++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ ...body, messages }),
    });
    if (!r.ok) { const e = new Error(r.status + ' ' + (await r.text()).slice(0, 300)); e.status = r.status; throw e; }
    const j = await r.json();
    if (j.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: j.content }); continue; }
    return j.content.filter(b => b.type === 'text').map(b => b.text).join('');
  }
  throw new Error('troppe pause_turn');
}

function parseBlocks(txt) {
  const a = txt.indexOf('{'), b = txt.lastIndexOf('}');
  const j = JSON.parse(txt.slice(a, b + 1));
  const ok = (j.blocks || []).filter(x => ['article', 'table', 'list'].includes(x.type));
  if (!ok.length) throw new Error('nessun blocco');
  return ok;
}

async function buildPage(n, extra = '') {
  const [sec, task, feeds, search, cols, words] = PAGES[n];
  let items = [];
  for (const k of feeds) for (const u of FEEDS[k] || []) items.push(...await readFeed(u));
  const fonti = items.length ? 'Notizie recenti dai feed (materiale di partenza):\n' + items.map(i => `- [${i.fonte}] ${i.titolo} — ${i.sommario}`).join('\n') : 'Nessun feed disponibile per questa pagina.';
  const meteo = n === 18 ? '\nDati meteo (Open-Meteo, 5 giorni):\n' + await weatherText() : '';
  const prompt = `Oggi è ${DATE_IT}. Pagina ${n + 1} di 19, sezione "${sec}".\nCompito: ${task}\n${fonti}${meteo}${extra}\n${search ? 'Usa la ricerca web per i dati aggiornati di oggi (fonti di riferimento: diretta.it, oasport.it, simonesalvador.it, hitparadaitalia.it, ilsole24ore.it, siti ufficiali).' : ''}\nRiempi completamente una pagina di giornale: circa ${words} parole in totale, tabelle incluse. ${SCHEMA}`;
  let err;
  for (let t = 0; t < 3; t++) {
    try { return { n, sezione: sec, cols, blocks: parseBlocks(await claude(prompt, search)), fonti: [...new Set(items.map(i => i.fonte))] }; }
    catch (e) { err = e; console.warn(`Pagina ${n + 1}, tentativo ${t + 1}:`, e.message); await sleep((e.status === 429 || e.status === 529 ? 30000 : 5000) * (t + 1)); }
  }
  throw err;
}

async function pool(tasks, size) {
  const res = []; let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < tasks.length) { const k = i++; res[k] = await tasks[k](); } }));
  return res;
}

(async () => {
  let prev = {};
  try { prev = JSON.parse(await fs.readFile('edition.json', 'utf8')); } catch {}
  const safe = n => async (extra) => {
    try { return await buildPage(n, extra); }
    catch (e) {
      console.error(`Pagina ${n + 1} fallita:`, e.message);
      const old = (prev.pages || []).find(p => p.n === n);
      return old ? { ...old, vecchia: true } : null;
    }
  };
  const inner = await pool(PAGES.map((_, n) => n).filter(n => n > 0).map(n => () => safe(n)()), 3);
  const titoli = inner.filter(Boolean).flatMap(p => p.blocks.filter(b => b.type === 'article').slice(0, 2).map(b => `pag. ${p.n + 1} (${p.sezione}): ${b.title}`)).join('\n');
  const first = await safe(0)(`\nTitoli già scritti nelle pagine interne (usali per i titoli di prima pagina):\n${titoli}`);
  const pages = [first, ...inner].filter(Boolean).sort((a, b) => a.n - b.n);
  if (pages.every(p => p.vecchia) || !pages.length) { console.error('Nessuna pagina nuova generata'); process.exit(1); }
  await fs.writeFile('edition.json', JSON.stringify({ data: DATE_ISO, dataLabel: DATE_IT, generata: now.toISOString(), pages }, null, 1));
  console.log('Edizione scritta:', pages.length, 'pagine');
})();
