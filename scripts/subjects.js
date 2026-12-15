/**
 * Saves the public subject text of each state tender so keyword search
 * can see words that are not in the category name.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const LATEST = path.join(ROOT, "data", "latest.json");
const JSONL = path.join(ROOT, "data", "subjects.jsonl");
const OUT = path.join(ROOT, "data", "subjects.json");
const CAP = 500;
const UA = "Mozilla/5.0";

function strip(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function doneIds() {
  const ids = new Set();
  if (fs.existsSync(OUT)) {
    for (const id of Object.keys(JSON.parse(fs.readFileSync(OUT, "utf8")))) ids.add(id);
  }
  if (!fs.existsSync(JSONL)) return ids;
  for (const line of fs.readFileSync(JSONL, "utf8").split("\n")) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    if (tab > 0) ids.add(line.slice(0, tab));
  }
  return ids;
}

let writeChain = Promise.resolve();
function writeLine(id, text) {
  const line = id + "\t" + text.replace(/[\t\n\r]/g, " ") + "\n";
  writeChain = writeChain.then(() => fs.promises.appendFile(JSONL, line));
  return writeChain;
}

class Jar {
  constructor() {
    this.map = new Map();
  }
  store(res) {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const cookie of list) {
      const pair = cookie.split(";")[0];
      const i = pair.indexOf("=");
      if (i > 0) this.map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  header() {
    return [...this.map].map(([key, value]) => key + "=" + value).join("; ");
  }
}

async function request(url, jar) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const headers = { "User-Agent": UA, Accept: "text/html" };
      if (jar.header()) headers.Cookie = jar.header();
      const res = await fetch(url, { headers });
      jar.store(res);
      if (res.status >= 500) throw new Error("HTTP " + res.status);
      return await res.text();
    } catch (err) {
      last = err;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw last;
}

async function worker(queue) {
  const jar = new Jar();
  await request("https://tenders.procurement.gov.ge/public/?lang=ge", jar);
  let used = 0;
  while (queue.length) {
    const id = queue.pop();
    if (!id) return;
    if (used++ % 250 === 0) await request("https://tenders.procurement.gov.ge/public/?lang=ge", jar);
    const appId = id.slice(4);
    let text = "";
    try {
      const html = await request(
        "https://tenders.procurement.gov.ge/public/library/controller.php?action=app_main&app_id=" + appId + "&lang=ge",
        jar
      );
      text = strip((html.match(/class="blabla">([\s\S]*?)<\/div>/) || [])[1]).slice(0, CAP);
    } catch (err) {
      console.log("fail", id, err.message);
      continue;
    }
    await writeLine(id, text);
    if (text.includes("გაბიონ")) console.log("gabion", id, text.slice(0, 100));
    if (queue.length % 500 === 0) console.log("left", queue.length);
  }
}

function compile() {
  const subjects = {};
  if (!fs.existsSync(JSONL)) return;
  for (const line of fs.readFileSync(JSONL, "utf8").split("\n")) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    if (tab < 1) continue;
    const text = line.slice(tab + 1);
    if (text) subjects[line.slice(0, tab)] = text;
  }
  fs.writeFileSync(OUT, JSON.stringify(subjects));
  const gabion = Object.values(subjects).filter((text) => text.includes("გაბიონ")).length;
  console.log("subjects", Object.keys(subjects).length, "gabion", gabion, "bytes", fs.statSync(OUT).size);
}

async function main() {
  const data = JSON.parse(fs.readFileSync(LATEST, "utf8"));
  const seen = doneIds();
  for (const tender of data.tenders) {
    if (!String(tender.id).startsWith("spa-") || seen.has(tender.id)) continue;
    if (tender.description && tender.description.length > 40) {
      await writeLine(tender.id, tender.description.slice(0, CAP));
      seen.add(tender.id);
    }
  }
  const queue = data.tenders
    .filter((tender) => String(tender.id).startsWith("spa-") && !seen.has(tender.id) && !(tender.description && tender.description.length > 40))
    .map((tender) => tender.id);
  console.log("todo", queue.length, "already", seen.size);
  if (queue.length) {
    await Promise.all(Array.from({ length: 8 }, () => worker(queue)));
  }
  compile();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
