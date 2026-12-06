  const parsed = JSON.parse(match[0]);
  let html = fs.readFileSync("index.html", "utf8");

  const startMarker = "const DEFAULT_EDITION = ";
  const endMarker = "const PAGE_NAMES = ";
  const startIdx = html.indexOf(startMarker);
  const pageNamesIdx = html.indexOf(endMarker);

  if (startIdx === -1 || pageNamesIdx === -1 || pageNamesIdx <= startIdx) {
    throw new Error("Marcatori DEFAULT_EDITION o PAGE_NAMES non trovati in index.html");
  }

  const jsonStart = startIdx + startMarker.length;
  const beforeJson = html.slice(0, jsonStart);
  const afterJson = html.slice(pageNamesIdx);

  html = beforeJson + JSON.stringify(parsed, null, 2) + ";\n\n    " + afterJson;
  fs.writeFileSync("index.html", html, "utf8");
  console.log("index.html aggiornato con successo.");
