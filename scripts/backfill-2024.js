/**
 * Download every public tender registered from 1 Jan 2024 on
 * tenders.procurement.gov.ge and etenders.ge. Resumes by chunk.
 */
const fs = require("fs");
const path = require("path");
const { loadArchive, saveArchive } = require("../lib/archive.cjs");

const ROOT = path.join(__dirname, "..");
const DAILY = process.argv.includes("--daily");
const PARTS = path.join(ROOT, "data", DAILY ? "parts-daily" : "parts");
const SPA = "https://tenders.procurement.gov.ge/public/";
const UA = "Mozilla/5.0 (compatible; TenderWatch/1.0)";
const TILL = "15.12.2026";

const FINISHED = new Set([
  "ხელშეკრულება დადებულია",
  "დასრულებულია უარყოფითი შედეგით",
  "არ შედგა",
  "შეწყვეტილია",
  "დასრულებული",
  "შეწყვეტილი",
  "ტენდერი არ შედგა",
]);

function chunks() {
  if (DAILY) {
    const from = process.env.DAILY_FROM || "01.01.2025";
    const till = process.env.DAILY_TILL || TILL;
    return [10, 20, 30, 40, 50, 70, 100, 110, 120, 130, 140].map((status) => ({
      id: "d" + status,
      status,
      from,
      till,
    }));
  }
  const list = [];
  for (const status of [10, 20, 30, 40, 50, 70, 100, 120, 130]) {
    list.push({ id: String(status), status, from: "01.01.2025", till: TILL });
  }
  for (const year of [2025, 2026]) {
    const till = year === 2026 ? TILL : `31.12.${year}`;
    list.push({ id: `110-${year}`, status: 110, from: `01.01.${year}`, till });
  }
  const quarters = [
    ["01.01", "31.03"],
    ["01.04", "30.06"],
    ["01.07", "30.09"],
    ["01.10", "31.12"],
  ];
  for (const year of [2025, 2026]) {
    for (const [start, end] of quarters) {
      if (year === 2026 && start === "01.10") {
        list.push({ id: `140-${year}-${start}`, status: 140, from: `${start}.${year}`, till: TILL });
        break;
      }
      if (year === 2026 && (start === "01.07" || start === "01.04" || start === "01.01")) {
        const till = end === "31.12" ? TILL : `${end}.${year}`;
        if (start === "01.10") continue;
        list.push({ id: `140-${year}-${start}`, status: 140, from: `${start}.${year}`, till });
        continue;
      }
      list.push({ id: `140-${year}-${start}`, status: 140, from: `${start}.${year}`, till: `${end}.${year}` });
    }
  }
  return list;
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
    return [...this.map].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function request(url, { method = "GET", body, jar } = {}) {
  let last;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const headers = { "User-Agent": UA, Accept: "text/html,*/*" };
      if (jar && jar.header()) headers.Cookie = jar.header();
      if (body) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
      const res = await fetch(url, { method, headers, body, redirect: "follow" });
      if (jar) jar.store(res);
      if (res.status >= 500) throw new Error("HTTP " + res.status);
      return await res.text();
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw last;
}

function strip(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parsePager(html) {
  const match = html.match(/(\d+)\s*(?:&nbsp;)?\s*ჩანაწერი[\s\S]*?გვერდი:\s*(\d+)\s*\/\s*(\d+)/);
  if (!match) return { records: 0, pages: 1 };
  return { records: Number(match[1]), pages: Number(match[3]) };
}

const STATUS_NAMES = [
  "დასრულებულია უარყოფითი შედეგით",
  "წინადადებების მიღება დასრულებულია",
  "წინადადებების მიღება დაწყებულია",
  "მიმდინარეობს ხელშეკრულების მომზადება",
  "გამარჯვებული მიმწოდებლის მიერ გადახდილია თანხა",
  "გამარჯვებული გამოვლენილია",
  "ხელშეკრულება დადებულია",
  "შერჩევა/შეფასება",
  "გამოცხადებულია",
  "შეწყვეტილია",
  "არ შედგა",
];

function cleanStatus(html) {
  const flat = strip(html);
  return STATUS_NAMES.find((name) => flat.startsWith(name)) || flat;
}

function themesFrom(text) {
  const themes = [];
  if (/სტადიონ/.test(text)) themes.push("სტადიონი");
  if (/პალეტ/.test(text)) themes.push("პალეტი");
  if (/პლასტმას|პლასტიკ/.test(text) && !/პლასტირ|პლასტილინ/.test(text)) themes.push("პლასტმასი");
  return themes.length ? themes : ["სხვა"];
}

function parseSpaList(html) {
  const rows = [];
  for (const part of html.split(/<tr id="A/).slice(1)) {
    const id = (part.match(/^(\d+)/) || [])[1];
    if (!id) continue;
    const category = strip((part.match(/შესყიდვის კატეგორია:\s*<span class="color-2">([\s\S]*?)<\/span>/) || [])[1]);
    const winner = strip((part.match(/გამარჯვებული:\s*([^<]+)/) || [])[1]);
    const participants = (part.match(/მონაწილეთა რაოდენობა\s*-\s*(\d+)/) || [])[1] || "";
    const status = cleanStatus((part.match(/<p class="status">([\s\S]*?)<\/p>/) || [])[1]);
    const amount = strip((part.match(/ღირებულება:[\s\S]*?<strong>([^<]+)<\/strong>/) || [])[1]);
    rows.push({
      source: "tenders.procurement.gov.ge",
      kind: "სახელმწიფო შესყიდვა",
      id: "spa-" + id,
      number: strip((part.match(/განცხადების ნომერი:\s*<strong>([^<]+)<\/strong>/) || [])[1]),
      title: category,
      themes: themesFrom(category),
      cpv: category,
      status,
      ongoing: !FINISHED.has(status),
      announced: strip((part.match(/გამოცხადების თარიღი:\s*([^<]+)/) || [])[1]),
      deadline: strip((part.match(/ვადა:\s*([^<]+)/) || [])[1]),
      buyer: strip((part.match(/შემსყიდველი:\s*<strong>([^<]+)<\/strong>/) || [])[1]),
      amount: amount ? amount + " ლარი" : "",
      type: strip((part.match(/<p class='lbl[^']*'>([\s\S]*?)<\/p>/) || [])[1]),
      bids: [],
      winners: winner ? [{ name: winner }] : [],
      participantsNote: participants ? "მონაწილეები: " + participants : "",
      bidsPublic: true,
      description: "",
      link: SPA + "?go=" + id + "&lang=ge",
    });
  }
  return rows;
}

/** Waits until everything is on disk, so compile() never reads a half-written file. */
function finish(stream) {
  return new Promise((resolve, reject) => {
    stream.on("error", reject);
    stream.end(resolve);
  });
}

async function crawlSpa(chunk) {
  const file = path.join(PARTS, chunk.id + ".jsonl");
  const mark = path.join(PARTS, chunk.id + ".done");
  if (fs.existsSync(mark)) {
    console.log("skip", chunk.id);
    return;
  }
  const progressPath = path.join(PARTS, chunk.id + ".page");
  let startPage = fs.existsSync(progressPath) ? Number(fs.readFileSync(progressPath, "utf8")) + 1 : 1;
  const jar = new Jar();
  await request(SPA + "?lang=ge", { jar });
  const params = new URLSearchParams({
    action: "search_app",
    app_t: "0",
    search: "",
    app_reg_id: "",
    app_shems_id: "0",
    app_monac_id: "0",
    app_particip_status_id: "0",
    app_donor_id: "0",
    app_status: String(chunk.status),
    app_agr_status: "0",
    app_type: "0",
    app_basecode: "0",
    app_codes: "",
    app_date_type: "1",
    app_date_from: chunk.from,
    app_date_tlll: chunk.till,
    app_amount_from: "",
    app_amount_to: "",
    app_currency: "2",
    app_pricelist: "0",
  });
  let html = await request(SPA + "library/controller.php", { method: "POST", body: params.toString(), jar });
  const pager = parsePager(html);
  console.log("chunk", chunk.id, pager.records, "pages", pager.pages, "from", startPage);
  const out = fs.createWriteStream(file, { flags: "a" });
  if (startPage <= 1) {
    for (const row of parseSpaList(html)) out.write(JSON.stringify(row) + "\n");
    startPage = 2;
  }
  for (let page = startPage; page <= pager.pages; page++) {
    html = await request(SPA + "library/controller.php?action=search_app&page=" + page, { jar });
    const rows = parseSpaList(html);
    for (const row of rows) out.write(JSON.stringify(row) + "\n");
    if (page % 10 === 0) {
      fs.writeFileSync(progressPath, String(page));
      console.log(" ", chunk.id, page + "/" + pager.pages);
    }
  }
  await finish(out);
  fs.writeFileSync(mark, "ok");
  console.log("done", chunk.id, pager.records);
}

function parseEt(html, kind) {
  const rows = [];
  const seen = new Set();
  for (const part of html.split(/tenderid=/).slice(1)) {
    const id = (part.match(/^(\d+)/) || [])[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const title = strip((part.match(/font-size:\s*medium">([^<]+)<\/span>/) || [])[1]);
    if (!title) continue;
    const announced = strip((part.match(/გამოცხადების თარიღი:\s*([^<]+)/) || [])[1]);
    const status = strip((part.match(/სტატუსი:\s*([^<]+)/) || [])[1]);
    rows.push({
      source: "etenders.ge",
      kind,
      id: "et-" + id,
      number: id,
      title,
      themes: themesFrom(title),
      cpv: "",
      status,
      ongoing: !FINISHED.has(status),
      announced,
      deadline: strip((part.match(/დასრულების თარიღი:\s*([^<]+)/) || [])[1]),
      buyer: strip((part.match(/NinoRegular;">([^<]*)<\/span>/) || [])[1]),
      amount: "",
      bids: [],
      winners: [],
      bidsPublic: false,
      participantsNote: ((part.match(/პრეტენდენტების რაოდენობა:\s*(\d+)/) || [])[1] || "")
        ? "პრეტენდენტები: " + (part.match(/პრეტენდენტების რაოდენობა:\s*(\d+)/) || [])[1]
        : "",
      description: "",
      link: "https://etenders.ge/view/" + id + "/",
    });
  }
  return rows;
}

function yearOf(value) {
  const match = String(value || "").match(/(\d{4})/);
  return match ? Number(match[1]) : 0;
}

async function crawlEt(kind, pathName) {
  const file = path.join(PARTS, "et-" + pathName + ".jsonl");
  const mark = path.join(PARTS, "et-" + pathName + ".done");
  if (fs.existsSync(mark)) return;
  const out = fs.createWriteStream(file, { flags: "a" });
  for (let page = 1; page <= 700; page++) {
    const url = `https://etenders.ge/${pathName}/?ss=-1&ts=__&kw=&tn=&br=&cpv=&st=&end=&stamm=&endamm=&pg=${page}`;
    const html = await request(url);
    const rows = parseEt(html, kind);
    if (!rows.length) break;
    const years = rows.map((row) => yearOf(row.announced)).filter(Boolean);
    const newest = Math.max(...years);
    for (const row of rows) {
      if (yearOf(row.announced) >= 2025) out.write(JSON.stringify(row) + "\n");
    }
    if (page % 25 === 0) console.log("et", pathName, page, "newest", newest);
    if (newest && newest < 2025) break;
    const maxPg = Math.max(0, ...[...html.matchAll(/[?&]pg=(\d+)/g)].map((m) => Number(m[1])));
    if (page >= maxPg) break;
  }
  await finish(out);
  fs.writeFileSync(mark, "ok");
}

async function pool(items, size, fn) {
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const item = items[cursor++];
      try {
        await fn(item);
      } catch (err) {
        console.log("fail", item.id || item, err.message);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}

function compile() {
  const byId = new Map();
  for (const tender of loadArchive(ROOT).tenders) byId.set(tender.id, tender);
  let fresh = 0;
  for (const name of fs.readdirSync(PARTS)) {
    if (!name.endsWith(".jsonl")) continue;
    for (const line of fs.readFileSync(path.join(PARTS, name), "utf8").split("\n")) {
      if (!line) continue;
      const row = JSON.parse(line);
      const prev = byId.get(row.id);
      fresh++;
      if (!prev) {
        byId.set(row.id, row);
        continue;
      }
      prev.status = row.status || prev.status;
      prev.ongoing = row.ongoing;
      prev.announced = prev.announced || row.announced;
      prev.deadline = prev.deadline || row.deadline;
      prev.buyer = prev.buyer || row.buyer;
      prev.amount = prev.amount || row.amount;
      if (row.title && !row.title.startsWith("გამარჯვებული")) prev.title = row.title;
      if (!(prev.winners || []).length && (row.winners || []).length) prev.winners = row.winners;
      if (row.cpv && !row.cpv.startsWith("გამარჯვებული")) prev.cpv = row.cpv;
      if (row.participantsNote) prev.participantsNote = row.participantsNote;
    }
  }
  const tenders = [...byId.values()].filter((tender) => yearOf(tender.announced) >= 2025);
  const payload = {
    updated: process.env.DAILY_STAMP || "15.12.2026 (თბილისი)",
    from: "01.01.2025",
    till: process.env.DAILY_TILL || TILL,
    tenders,
  };
  saveArchive(ROOT, payload);
  console.log("compiled", tenders.length, "seen lines", fresh, "ongoing", tenders.filter((t) => t.ongoing).length);
}

async function main() {
  fs.mkdirSync(PARTS, { recursive: true });
  await pool(chunks(), 8, crawlSpa);
  const left = chunks().filter((chunk) => !fs.existsSync(path.join(PARTS, chunk.id + ".done")));
  if (left.length) {
    console.log("retry", left.map((chunk) => chunk.id).join(" "));
    await pool(left, 4, crawlSpa);
    const failed = left.filter((chunk) => !fs.existsSync(path.join(PARTS, chunk.id + ".done")));
    // Stop before the archive is stamped as updated, so the next backup run tries again.
    if (failed.length) throw new Error("source did not answer for: " + failed.map((chunk) => chunk.id).join(" "));
  }
  await pool(
    [
      ["შესყიდვა", "search"],
      ["გაყიდვა", "searchsale"],
    ],
    2,
    ([kind, pathName]) => crawlEt(kind, pathName)
  );
  compile();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
