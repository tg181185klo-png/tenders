/**
 * Pull every in-progress state tender (all categories) and recent etenders
 * listings, then merge them into data/latest.json without dropping richer rows.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const LATEST = path.join(ROOT, "data", "latest.json");
const SPA = "https://tenders.procurement.gov.ge/public/";
const UA = "Mozilla/5.0 (compatible; TenderWatch/1.0)";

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
    return [...this.map].map(([k, v]) => k + "=" + v).join("; ");
  }
}

async function request(url, { method = "GET", body, jar } = {}) {
  const headers = { "User-Agent": UA, Accept: "text/html,*/*" };
  if (jar && jar.header()) headers.Cookie = jar.header();
  if (body) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
  const res = await fetch(url, { method, headers, body, redirect: "follow" });
  if (jar) jar.store(res);
  if (res.status >= 500) throw new Error("HTTP " + res.status);
  return res.text();
}

function strip(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function parsePager(html) {
  const match = html.match(/(\d+)\s*(?:&nbsp;)?\s*ჩანაწერი[\s\S]*?გვერდი:\s*(\d+)\s*\/\s*(\d+)/);
  if (!match) return { records: 0, pages: 1 };
  return { records: Number(match[1]), pages: Number(match[3]) };
}

function parseSpaList(html) {
  const rows = [];
  for (const part of html.split(/<tr id="A/).slice(1)) {
    const id = (part.match(/^(\d+)/) || [])[1];
    if (!id) continue;
    rows.push({
      id: "spa-" + id,
      spaId: id,
      number: strip((part.match(/განცხადების ნომერი:\s*<strong>([^<]+)<\/strong>/) || [])[1]),
      status: strip((part.match(/<p class="status">([\s\S]*?)<\/p>/) || [])[1]),
      type: strip((part.match(/<p class='lbl[^']*'>([\s\S]*?)<\/p>/) || [])[1]),
      announced: strip((part.match(/გამოცხადების თარიღი:\s*([^<]+)/) || [])[1]),
      deadline: strip((part.match(/ვადა:\s*([^<]+)/) || [])[1]),
      buyer: strip((part.match(/შემსყიდველი:\s*<strong>([^<]+)<\/strong>/) || [])[1]),
      category: strip((part.match(/class="color-2">([\s\S]*?)<\/span>/) || [])[1]),
      amount: strip((part.match(/ღირებულება:[\s\S]*?<strong>([^<]+)<\/strong>/) || [])[1]),
    });
  }
  return rows;
}

const FINISHED = new Set([
  "ხელშეკრულება დადებულია",
  "დასრულებულია უარყოფითი შედეგით",
  "არ შედგა",
  "შეწყვეტილია",
  "დასრულებული",
  "შეწყვეტილი",
  "ტენდერი არ შედგა",
]);

function themesFrom(text) {
  const themes = [];
  if (/სტადიონ/.test(text)) themes.push("სტადიონი");
  if (/პალეტ/.test(text)) themes.push("პალეტი");
  if (/პლასტმას|პლასტიკ/.test(text) && !/პლასტირ|პლასტილინ/.test(text)) themes.push("პლასტმასი");
  return themes;
}

function listToTender(row) {
  const blob = row.category + " " + row.type;
  const themes = themesFrom(blob);
  return {
    source: "tenders.procurement.gov.ge",
    kind: "სახელმწიფო შესყიდვა",
    id: row.id,
    number: row.number,
    title: row.category || row.number,
    themes: themes.length ? themes : ["სხვა"],
    cpv: row.category || "",
    status: row.status,
    ongoing: !FINISHED.has(row.status),
    announced: row.announced,
    deadline: row.deadline,
    buyer: row.buyer,
    buyerCode: "",
    amount: row.amount ? row.amount + (row.amount.includes("ლარ") || row.amount.includes("GEL") ? "" : " ლარი") : "",
    type: row.type,
    bids: [],
    winners: [],
    bidsPublic: true,
    description: "",
    link: SPA + "?go=" + row.spaId + "&lang=ge",
  };
}

async function spaStatus(jar, status, from, till) {
  const params = new URLSearchParams({
    action: "search_app",
    app_t: "0",
    search: "",
    app_reg_id: "",
    app_shems_id: "0",
    app_monac_id: "0",
    app_particip_status_id: "0",
    app_donor_id: "0",
    app_status: String(status),
    app_agr_status: "0",
    app_type: "0",
    app_basecode: "0",
    app_codes: "",
    app_date_type: "1",
    app_date_from: from,
    app_date_tlll: till,
    app_amount_from: "",
    app_amount_to: "",
    app_currency: "2",
    app_pricelist: "0",
  });
  let html = await request(SPA + "library/controller.php", { method: "POST", body: params.toString(), jar });
  const pager = parsePager(html);
  console.log("spa status", status, pager.records, "pages", pager.pages);
  if (pager.pages > 800) {
    console.log("skip status", status, "too many pages");
    return [];
  }
  const rows = parseSpaList(html);
  for (let page = 2; page <= pager.pages; page++) {
    html = await request(SPA + "library/controller.php?action=search_app&page=" + page, { jar });
    rows.push(...parseSpaList(html));
    if (page % 25 === 0) console.log("  page", page, "rows", rows.length);
  }
  return rows;
}

function parseEt(html) {
  const rows = [];
  const seen = new Set();
  for (const part of html.split(/tenderid=/).slice(1)) {
    const id = (part.match(/^(\d+)/) || [])[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const title = strip((part.match(/font-size:\s*medium">([^<]+)<\/span>/) || [])[1]);
    if (!title) continue;
    rows.push({
      id,
      buyer: strip((part.match(/NinoRegular;">([^<]*)<\/span>/) || [])[1]),
      title,
      announced: strip((part.match(/გამოცხადების თარიღი:\s*([^<]+)/) || [])[1]),
      deadline: strip((part.match(/დასრულების თარიღი:\s*([^<]+)/) || [])[1]),
      status: strip((part.match(/სტატუსი:\s*([^<]+)/) || [])[1]),
      participants: (part.match(/პრეტენდენტების რაოდენობა:\s*(\d+)/) || [])[1] || "",
    });
  }
  return rows;
}

async function etenders(kind, pathName, maxPages) {
  const map = new Map();
  for (let page = 1; page <= maxPages; page++) {
    const url = `https://etenders.ge/${pathName}/?ss=-1&ts=__&kw=&tn=&br=&cpv=&st=&end=&stamm=&endamm=&pg=${page}`;
    const html = await request(url);
    const rows = parseEt(html);
    console.log("et", kind, page, rows.length);
    if (!rows.length) break;
    for (const row of rows) {
      if (!map.has(row.id)) map.set(row.id, { ...row, kind });
    }
    const maxPg = Math.max(0, ...[...html.matchAll(/[?&]pg=(\d+)/g)].map((m) => Number(m[1])));
    if (page >= maxPg) break;
  }
  return [...map.values()].map((row) => {
    const themes = themesFrom(row.title);
    const status = row.status;
    return {
      source: "etenders.ge",
      kind,
      id: "et-" + row.id,
      number: row.id,
      title: row.title,
      themes: themes.length ? themes : ["სხვა"],
      cpv: "",
      status,
      ongoing: !FINISHED.has(status),
      announced: row.announced,
      deadline: row.deadline,
      buyer: row.buyer,
      buyerCode: "",
      amount: "",
      bids: [],
      winners: [],
      bidsPublic: false,
      participantsNote: row.participants ? "პრეტენდენტების რაოდენობა: " + row.participants : "",
      description: "",
      link: "https://etenders.ge/view/" + row.id + "/",
    };
  });
}

function merge(existing, incoming) {
  const byId = new Map(existing.map((tender) => [tender.id, tender]));
  let added = 0;
  for (const row of incoming) {
    const prev = byId.get(row.id);
    if (!prev) {
      byId.set(row.id, row);
      added++;
      continue;
    }
    prev.status = row.status || prev.status;
    prev.ongoing = row.ongoing;
    prev.announced = prev.announced || row.announced;
    prev.deadline = prev.deadline || row.deadline;
    prev.buyer = prev.buyer || row.buyer;
    prev.amount = prev.amount || row.amount;
    if ((prev.themes || []).includes("სხვა") && row.themes && !row.themes.includes("სხვა")) prev.themes = row.themes;
  }
  return { tenders: [...byId.values()], added };
}

async function main() {
  const current = JSON.parse(fs.readFileSync(LATEST, "utf8"));
  const jar = new Jar();
  await request(SPA + "?lang=ge", { jar });
  const till = "15.12.2026";
  const lists = [];
  for (const status of [10, 20, 30, 40, 50, 130]) {
    lists.push(...(await spaStatus(jar, status, "01.01.2025", till)));
  }
  lists.push(...(await spaStatus(jar, 140, "01.11.2026", till)));
  const incoming = lists.map(listToTender);
  incoming.push(...(await etenders("შესყიდვა", "search", 8)));
  incoming.push(...(await etenders("გაყიდვა", "searchsale", 4)));
  const merged = merge(current.tenders, incoming);
  const stamp = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tbilisi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  const payload = {
    ...current,
    updated: stamp.replace(",", "") + " (თბილისი)",
    tenders: merged.tenders,
  };
  fs.writeFileSync(LATEST, JSON.stringify(payload));
  console.log("total", payload.tenders.length, "added", merged.added, "ongoing", payload.tenders.filter((t) => t.ongoing).length);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
