/**
 * Daily public-tender snapshot: stadiums, pallets, plastic goods.
 * Sources: tenders.procurement.gov.ge and etenders.ge
 * Writes index.html next to this script.
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = __dirname;
const DATA = path.join(ROOT, "data");
const HTML_PATH = path.join(ROOT, "index.html");
const LATEST_PATH = path.join(DATA, "latest.json");
const PREVIOUS_PATH = path.join(DATA, "previous.json");
const CHANGES_PATH = path.join(DATA, "changes.json");

const SPA = "https://tenders.procurement.gov.ge/public/";
const UA = "Mozilla/5.0 (compatible; TenderWatch/1.0)";
const FROM = "01.01.2024";

const SPA_CODES = [
  { code: "45212224", theme: "სტადიონი" },
  { code: "44143000", theme: "პალეტი" },
  { code: "44619500", theme: "პალეტი" },
  { code: "19520000", theme: "პლასტმასი" },
  { code: "39111000", theme: "პლასტმასი", text: /პლასტ|სტადიონ/ },
  { code: "39111200", theme: "პლასტმასი", text: /პლასტ|სტადიონ/ },
  { code: "39112000", theme: "პლასტმასი", text: /პლასტ|სტადიონ/ },
  { code: "39113300", theme: "პლასტმასი", text: /პლასტ|სტადიონ/ },
  { code: "44617000", theme: "პლასტმასი", text: /პლასტ/ },
  { code: "44617300", theme: "პლასტმასი", text: /პლასტ/ },
  { code: "44618100", theme: "პლასტმასი", text: /პლასტ/ },
  { code: "44619000", theme: "პლასტმასი", text: /პლასტ/ },
  { code: "44619100", theme: "პლასტმასი", text: /პლასტ/ },
];

const ET_QUERIES = [
  ["search", "შესყიდვა", "სტადიონ"],
  ["search", "შესყიდვა", "პალეტ"],
  ["search", "შესყიდვა", "პლასტმას"],
  ["search", "შესყიდვა", "პლასტიკ"],
  ["searchsale", "გაყიდვა", "სტადიონ"],
  ["searchsale", "გაყიდვა", "პალეტ"],
  ["searchsale", "გაყიდვა", "პლასტმას"],
  ["searchsale", "გაყიდვა", "პლასტიკ"],
];

const FINISHED = new Set([
  "ხელშეკრულება დადებულია",
  "დასრულებულია უარყოფითი შედეგით",
  "არ შედგა",
  "შეწყვეტილია",
  "დასრულებული",
  "შეწყვეტილი",
  "ტენდერი არ შედგა",
]);

function pushSupabase() {
  const script = path.join(ROOT, "scripts", "sync-supabase.mjs");
  if (!fs.existsSync(script)) return;
  const result = spawnSync(process.execPath, [script], { cwd: ROOT, stdio: "inherit" });
  if (result.status) console.log("supabase push exit", result.status);
}

function tbilisiStamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tbilisi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return {
    iso: `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}+04:00`,
    label: `${g("day")}.${g("month")}.${g("year")} ${g("hour")}:${g("minute")} (თბილისი)`,
    till: `${g("day")}.${g("month")}.${g("year")}`,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function decode(s) {
  if (!s) return "";
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/`/g, "");
}

function strip(html) {
  return decode(
    String(html || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+\n/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{2,}/g, "\n")
  ).trim();
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(s) {
  const t = decode(s).replace(/\s+/g, " ").trim();
  return t;
}

class CookieJar {
  constructor() {
    this.map = new Map();
  }
  store(res) {
    const list =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : [];
    for (const c of list) {
      const pair = c.split(";")[0];
      const i = pair.indexOf("=");
      if (i > 0) this.map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  header() {
    return [...this.map].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function request(url, { method = "GET", body, jar, retries = 3 } = {}) {
  let last;
  for (let n = 0; n < retries; n++) {
    try {
      const headers = { "User-Agent": UA, Accept: "text/html,*/*" };
      if (jar && jar.header()) headers.Cookie = jar.header();
      if (body) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
      const res = await fetch(url, { method, headers, body, redirect: "follow" });
      if (jar) jar.store(res);
      const text = await res.text();
      if (res.status >= 500) throw new Error("HTTP " + res.status);
      return text;
    } catch (err) {
      last = err;
      await sleep(400 * (n + 1));
    }
  }
  throw last;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

function themesFromText(text) {
  const themes = [];
  if (/სტადიონ/.test(text)) themes.push("სტადიონი");
  if (/პალეტ/.test(text)) themes.push("პალეტი");
  if (/პლასტმას|პლასტიკ/.test(text) && !/პლასტირ|პლასტილინ/.test(text)) themes.push("პლასტმასი");
  return themes;
}

function isOngoing(status) {
  const s = (status || "").replace(/\s+/g, " ").trim();
  if (!s) return true;
  return !FINISHED.has(s);
}

function parsePager(html) {
  const m = html.match(/(\d+)\s*(?:&nbsp;)?\s*ჩანაწერი[\s\S]*?გვერდი:\s*(\d+)\s*\/\s*(\d+)/);
  if (!m) return { records: 0, pages: 1 };
  return { records: Number(m[1]), pages: Number(m[3]) };
}

function parseSpaList(html) {
  const rows = [];
  const parts = html.split(/<tr id="A/).slice(1);
  for (const part of parts) {
    const id = (part.match(/^(\d+)/) || [])[1];
    const key = (part.match(/ShowApp\(\d+,'',0,'([a-f0-9]+)'\)/) || [])[1] || "";
    const status = strip((part.match(/<p class="status">([\s\S]*?)<\/p>/) || [])[1]);
    const type = strip((part.match(/<p class='lbl[^']*'>([\s\S]*?)<\/p>/) || [])[1]);
    const number = strip((part.match(/განცხადების ნომერი:\s*<strong>([^<]+)<\/strong>/) || [])[1]);
    const announced = strip((part.match(/გამოცხადების თარიღი:\s*([^<]+)/) || [])[1]);
    const deadline = strip((part.match(/ვადა:\s*([^<]+)/) || [])[1]);
    const buyer = strip((part.match(/შემსყიდველი:\s*<strong>([^<]+)<\/strong>/) || [])[1]);
    const category = strip((part.match(/class="color-2">([\s\S]*?)<\/span>/) || [])[1]);
    const amount = money((part.match(/ღირებულება:[\s\S]*?<strong>([^<]+)<\/strong>/) || [])[1]);
    if (id) rows.push({ id, key, status, type, number, announced, deadline, buyer, category, amount });
  }
  return rows;
}

function field(html, label) {
  const re = new RegExp(`<td>\\s*${label}\\s*</td>\\s*<td[^>]*>([\\s\\S]*?)</td>`, "i");
  const m = html.match(re);
  return m ? strip(m[1]) : "";
}

function parseSpaMain(html) {
  const cpv = [...html.matchAll(/<li[\s\S]*?(\d{8})\s*-\s*([^<]+)/g)].map((m) => ({
    code: m[1],
    name: strip(m[2]),
  }));
  const description = strip((html.match(/class="blabla">([\s\S]*?)<\/div>/) || [])[1]);
  const buyerId = (html.match(/ShowProfile\((\d+)\)/) || [])[1] || "";
  return {
    type: field(html, "შესყიდვის ტიპი"),
    number: field(html, "განცხადების ნომერი"),
    status: field(html, "შესყიდვის სტატუსი"),
    announced: field(html, "შესყიდვის გამოცხადების თარიღი"),
    bidStart: field(html, "წინადადებების მიღება იწყება"),
    bidEnd: field(html, "წინადადებების მიღება მთავრდება"),
    amount: field(html, "შესყიდვის სავარაუდო ღირებულება"),
    category: field(html, "შესყიდვის კატეგორია"),
    vat: field(html, "წინადადება წარმოდგენილი უნდა იყოს"),
    guarantee: field(html, "გარანტიის ოდენობა"),
    step: field(html, "შეთავაზების ფასის კლების ბიჯი"),
    cpv,
    description,
    buyerId,
  };
}

function parseBids(html) {
  const rows = [];
  const parts = html.split(/ShowProfile\(/).slice(1);
  for (const part of parts) {
    const orgId = (part.match(/^(\d+)\)/) || [])[1];
    const name = strip((part.match(/<span class="color-1">([\s\S]*?)<\/span>/) || [])[1]);
    const amounts = [...part.matchAll(/<td class="activebid1">([\s\S]*?)<\/td>/g)].map((m) => strip(m[1]));
    if (!orgId || !name) continue;
    rows.push({
      orgId,
      name,
      lastAmount: (amounts[0] || "").split("\n")[0].trim(),
      firstAmount: (amounts[1] || "").split("\n")[0].trim(),
      lastTime: ((amounts[0] || "").split("\n")[1] || "").trim(),
    });
  }
  return rows;
}

function parseContract(html) {
  const contracts = [];
  const blocks = html.match(/<!--[\s\S]*?-->/g) || [];
  const re = /ShowProfile\((\d+)\)[\s\S]{0,160}?<strong>([^<]+)<\/strong>[\s\S]{0,120}?ნომერი\/თანხა:\s*([^<]+)/g;
  for (const block of blocks) {
    if (!block.includes("ნომერი/თანხა")) continue;
    let m;
    while ((m = re.exec(block))) {
      contracts.push({
        orgId: m[1],
        name: strip(m[2]),
        contract: strip(m[3]),
      });
    }
  }
  return contracts;
}

function parseEtList(html) {
  const rows = [];
  const seen = new Set();
  const parts = html.split(/tenderid=/).slice(1);
  for (const part of parts) {
    const id = (part.match(/^(\d+)/) || [])[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const buyer = strip((part.match(/NinoRegular;">([^<]*)<\/span>/) || [])[1]);
    const title = strip((part.match(/font-size:\s*medium">([^<]+)<\/span>/) || [])[1]);
    const announced = strip((part.match(/გამოცხადების თარიღი:\s*([^<]+)/) || [])[1]);
    const deadline = strip((part.match(/დასრულების თარიღი:\s*([^<]+)/) || [])[1]);
    const status = strip((part.match(/სტატუსი:\s*([^<]+)/) || [])[1]);
    const participants = (part.match(/პრეტენდენტების რაოდენობა:\s*(\d+)/) || [])[1] || "";
    if (title) rows.push({ id, buyer, title, announced, deadline, status, participants });
  }
  return rows;
}

function parseEtDetail(html) {
  const text = strip(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " "));
  const labels = [
    "განცხადების ნომერი",
    "უნიკალური ნახვების რაოდენობა",
    "სტატუსი",
    "განცხადების დასრულებამდე",
    "წინადადებების წარდგენის ფორმა",
    "ტენდერის ტიპი",
    "გამოცხადების თარიღი",
    "წინადადებების მიღების დაწყება",
    "წინადადებების მიღების დასრულება",
    "პრეტენდენტებმა წინადადება უნდა წარმოადგინონ",
    "მაქსიმალური ღირებულება",
    "ფასის კლების მინიმალური ბიჯი",
    "მიწოდების / მომსახურების ადგილი",
  ];
  const marks = labels
    .map((label) => ({ label, at: text.indexOf(label) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at);
  const pick = (label) => {
    const i = marks.findIndex((m) => m.label === label);
    if (i < 0) return "";
    const start = marks[i].at + label.length;
    const end = i + 1 < marks.length ? marks[i + 1].at : start + 180;
    return text
      .slice(start, end)
      .replace(/^[\s:]+/, "")
      .replace(/\s+/g, " ")
      .trim();
  };
  return {
    status: pick("სტატუსი"),
    announced: pick("გამოცხადების თარიღი"),
    bidStart: pick("წინადადებების მიღების დაწყება"),
    bidEnd: pick("წინადადებების მიღების დასრულება"),
    amount: pick("მაქსიმალური ღირებულება"),
    place: pick("მიწოდების / მომსახურების ადგილი"),
    type: pick("ტენდერის ტიპი"),
    vat: pick("პრეტენდენტებმა წინადადება უნდა წარმოადგინონ"),
  };
}

async function repair(stamp) {
  const payload = JSON.parse(fs.readFileSync(LATEST_PATH, "utf8"));
  const jar = new CookieJar();
  await request(SPA + "?lang=ge", { jar });
  const listed = new Map();
  for (const [pathName, kind, kw] of ET_QUERIES) {
    let page = 1;
    let guard = 0;
    while (guard < 40) {
      guard++;
      const url =
        `https://etenders.ge/${pathName}/?ss=-1&ts=__&kw=` +
        encodeURIComponent(kw) +
        `&tn=&br=&cpv=&st=&end=&stamm=&endamm=&pg=${page}`;
      const html = await request(url);
      const rows = parseEtList(html);
      if (!rows.length) break;
      for (const row of rows) {
        const themes = themesFromText(row.title);
        if (!themes.length) continue;
        const prev = listed.get(row.id) || { ...row, themes: new Set(), kinds: new Set() };
        for (const t of themes) prev.themes.add(t);
        prev.kinds.add(kind);
        prev.status = row.status;
        listed.set(row.id, prev);
      }
      const maxPg = Math.max(0, ...[...html.matchAll(/[?&]pg=(\d+)/g)].map((m) => Number(m[1])));
      if (page >= maxPg) break;
      page += 1;
    }
  }
  for (const t of payload.tenders) {
    if (!String(t.id).startsWith("et-")) continue;
    const row = listed.get(t.id.slice(3));
    if (!row) continue;
    t.status = row.status;
    t.ongoing = isOngoing(row.status);
    if (t.amount && t.amount.length > 80) t.amount = "";
    if (t.deadline && !/\d/.test(t.deadline)) t.deadline = row.deadline;
  }
  const profiles = new Map();
  function loadProfile(orgId) {
    if (!orgId) return Promise.resolve(null);
    if (profiles.has(orgId)) return profiles.get(orgId);
    const p = request(SPA + "library/controller.php?action=profile&org_id=" + orgId, { jar })
      .then((html) => {
        const name = strip((html.match(/<br\s*\/?>\s*<strong>([^<]+)<\/strong>/) || [])[1] || "");
        const code = strip((html.match(/საიდენტიფიკაციო კოდი<\/td>\s*<td>([^<]*)</) || [])[1]);
        return { name, code };
      })
      .catch(() => null);
    profiles.set(orgId, p);
    return p;
  }
  const spa = payload.tenders.filter(
    (t) => String(t.id).startsWith("spa-") && (/ხელშეკრულება|გამარჯვებული/.test(t.status) || (t.winners || []).length)
  );
  console.log("repair contracts", spa.length, "et listed", listed.size);
  await pool(spa, 4, async (t) => {
    const appId = t.id.slice(4);
    try {
      const html = await request(SPA + "library/controller.php?action=agency_docs&app_id=" + appId, { jar });
      const contracts = parseContract(html);
      const winners = [];
      for (const c of contracts) {
        const prof = await loadProfile(c.orgId);
        winners.push({
          name: (prof && prof.name) || c.name,
          code: (prof && prof.code) || "",
          amount: c.contract,
        });
      }
      if (winners.length) t.winners = winners;
    } catch (err) {
      console.log("contract fail", appId, err.message);
    }
  });
  payload.updated = stamp.label;
  payload.updatedIso = stamp.iso;
  fs.writeFileSync(LATEST_PATH, JSON.stringify(payload), "utf8");
  const changes = { added: [], changed: [], removed: [] };
  fs.writeFileSync(HTML_PATH, render(payload, changes), "utf8");
  pushSupabase();
  const ongoing = payload.tenders.filter((t) => t.ongoing).length;
  console.log("repaired", payload.tenders.length, "ongoing", ongoing);
}

async function main() {
  fs.mkdirSync(DATA, { recursive: true });
  const stamp = tbilisiStamp();
  console.log("start", stamp.label);
  if (process.argv.includes("--repair")) {
    await repair(stamp);
    return;
  }

  const jar = new CookieJar();
  const etOnly = process.argv.includes("--et-only");
  let spaTenders = [];
  if (!etOnly) {
  await request(SPA + "?lang=ge", { jar });

  const byId = new Map();

  for (const q of SPA_CODES) {
    const params = new URLSearchParams({
      action: "search_app",
      app_t: "0",
      search: "",
      app_reg_id: "",
      app_shems_id: "0",
      app_monac_id: "0",
      app_particip_status_id: "0",
      app_donor_id: "0",
      app_status: "0",
      app_agr_status: "0",
      app_type: "0",
      app_basecode: "0",
      app_codes: q.code,
      app_date_type: "1",
      app_date_from: FROM,
      app_date_tlll: stamp.till,
      app_amount_from: "",
      app_amount_to: "",
      app_currency: "2",
      app_pricelist: "0",
    });
    let html = await request(SPA + "library/controller.php", {
      method: "POST",
      body: params.toString(),
      jar,
    });
    const pager = parsePager(html);
    console.log("spa", q.code, pager.records, "pages", pager.pages);
    if (pager.records > 3000) {
      console.log("skip too broad", q.code);
      continue;
    }
    const rows = parseSpaList(html);
    for (let p = 2; p <= pager.pages; p++) {
      await sleep(80);
      html = await request(SPA + "library/controller.php?action=search_app&page=" + p, { jar });
      rows.push(...parseSpaList(html));
    }
    for (const row of rows) {
      const prev = byId.get(row.id);
      if (prev) {
        prev.themes.add(q.theme);
        prev.codes.add(q.code);
        if (q.text) prev.texts.push(q.text);
      } else {
        byId.set(row.id, {
          ...row,
          themes: new Set([q.theme]),
          codes: new Set([q.code]),
          texts: q.text ? [q.text] : [],
        });
      }
    }
  }

  console.log("spa unique", byId.size);

  const profiles = new Map();
  function loadProfile(orgId) {
    if (!orgId) return Promise.resolve(null);
    if (profiles.has(orgId)) return profiles.get(orgId);
    const p = (async () => {
      await sleep(40);
      const html = await request(
        SPA + "library/controller.php?action=profile&org_id=" + orgId,
        { jar }
      );
      const name = strip((html.match(/<strong>([^<]+)<\/strong>/g) || []).slice(-1)[0] || "");
      const code = strip((html.match(/საიდენტიფიკაციო კოდი<\/td>\s*<td>([^<]*)</) || [])[1]);
      return { orgId, name: name.replace(/<\/?strong>/g, ""), code };
    })().catch(() => null);
    profiles.set(orgId, p);
    return p;
  }

  const spaItems = [...byId.values()];
  await pool(spaItems, 4, async (item) => {
    try {
      const html = await request(
        `${SPA}library/controller.php?action=app_main&app_id=${item.id}&key=${item.key}`,
        { jar }
      );
      const main = parseSpaMain(html);
      const blob = `${main.description}\n${main.cpv.map((c) => c.name).join(" ")}`;
      const extra = themesFromText(blob);
      for (const t of extra) item.themes.add(t);
      if (item.texts.length) {
        const ok = item.texts.some((re) => re.test(blob));
        const forced = [...item.codes].some((c) =>
          ["45212224", "44143000", "44619500", "19520000"].includes(c)
        );
        if (!ok && !forced && extra.length === 0) {
          item.drop = true;
          return;
        }
      }
      item.main = main;
      item.buyerId = main.buyerId;
      if (main.status) item.status = main.status;
      if (main.number) item.number = main.number;
      if (main.announced) item.announced = main.announced;
      if (main.bidEnd) item.deadline = main.bidEnd;
      if (main.amount) item.amount = main.amount;
      if (main.type) item.type = main.type;

      const needBids = item.status && !item.status.startsWith("გამოცხადებულია");
      if (needBids) {
        const bidsHtml = await request(
          `${SPA}library/controller.php?action=app_bids&app_id=${item.id}&key=${item.key}`,
          { jar }
        );
        item.bids = parseBids(bidsHtml);
        if (/ხელშეკრულება|გამარჯვებული/.test(item.status)) {
          const resHtml = await request(
            `${SPA}library/controller.php?action=agency_docs&app_id=${item.id}&key=${item.key}`,
            { jar }
          );
          item.contracts = parseContract(resHtml);
        }
      } else {
        item.bids = [];
        item.contracts = [];
      }
    } catch (err) {
      console.log("spa detail fail", item.id, err.message);
      item.bids = item.bids || [];
      item.main = item.main || { description: "", cpv: [] };
    }
  });

  const kept = spaItems.filter((x) => !x.drop && x.main);
  console.log("spa kept", kept.length);

  const orgIds = new Set();
  for (const item of kept) {
    if (item.buyerId) orgIds.add(item.buyerId);
    for (const b of item.bids || []) orgIds.add(b.orgId);
    for (const c of item.contracts || []) orgIds.add(c.orgId);
  }
  await pool([...orgIds], 4, (id) => loadProfile(id));

  for (const item of kept) {
    const buyer = item.buyerId ? await loadProfile(item.buyerId) : null;
    const bids = [];
    for (const b of item.bids || []) {
      const prof = await loadProfile(b.orgId);
      bids.push({
        name: (prof && prof.name) || b.name,
        code: (prof && prof.code) || "",
        lastAmount: b.lastAmount,
        firstAmount: b.firstAmount,
        time: b.lastTime,
      });
    }
    const winners = [];
    for (const c of item.contracts || []) {
      const prof = await loadProfile(c.orgId);
      winners.push({
        name: (prof && prof.name) || c.name,
        code: (prof && prof.code) || "",
        amount: c.contract,
      });
    }
    const cpvText = (item.main.cpv || [])
      .map((c) => `${c.code} ${c.name}`)
      .filter((v, i, a) => a.indexOf(v) === i)
      .join("; ");
    spaTenders.push({
      source: "tenders.procurement.gov.ge",
      kind: "სახელმწიფო შესყიდვა",
      id: "spa-" + item.id,
      number: item.number,
      title: (item.main.description || "").split("\n")[0].slice(0, 280) || item.category || item.number,
      themes: [...item.themes],
      cpv: cpvText || item.category,
      status: item.status,
      ongoing: isOngoing(item.status),
      announced: item.announced,
      deadline: item.deadline,
      bidStart: item.main.bidStart || "",
      buyer: item.buyer,
      buyerCode: (buyer && buyer.code) || "",
      amount: item.amount ? item.amount + (item.amount.includes("GEL") || item.amount.includes("ლარ") ? "" : " ლარი") : "",
      type: item.type,
      vat: item.main.vat || "",
      guarantee: item.main.guarantee || "",
      place: "",
      participantsNote: "",
      bids,
      winners,
      bidsPublic: true,
      description: (item.main.description || "").slice(0, 1200),
      link: `${SPA}?go=${item.id}&lang=ge`,
    });
  }
  } else if (fs.existsSync(LATEST_PATH)) {
    spaTenders = JSON.parse(fs.readFileSync(LATEST_PATH, "utf8")).tenders.filter((t) =>
      String(t.source).startsWith("tenders")
    );
    console.log("reuse spa", spaTenders.length);
  }

  const etMap = new Map();
  for (const [pathName, kind, kw] of ET_QUERIES) {
    let page = 1;
    let guard = 0;
    while (page && guard < 40) {
      guard++;
      const url =
        `https://etenders.ge/${pathName}/?ss=-1&ts=__&kw=` +
        encodeURIComponent(kw) +
        `&tn=&br=&cpv=&st=&end=&stamm=&endamm=&pg=${page}`;
      const html = await request(url);
      const rows = parseEtList(html);
      console.log("et", kind, kw, "page", page, rows.length);
      if (!rows.length) break;
      let fresh = 0;
      for (const row of rows) {
        const themes = themesFromText(row.title);
        if (!themes.length) continue;
        const prev = etMap.get(row.id);
        if (prev) {
          for (const t of themes) prev.themes.add(t);
          prev.kinds.add(kind);
        } else {
          fresh++;
          etMap.set(row.id, { ...row, themes: new Set(themes), kinds: new Set([kind]) });
        }
      }
      const maxPg = Math.max(0, ...[...html.matchAll(/[?&]pg=(\d+)/g)].map((m) => Number(m[1])));
      if (page >= maxPg) break;
      page += 1;
      await sleep(120);
    }
  }
  console.log("et unique", etMap.size);

  const etItems = [...etMap.values()];
  await pool(etItems, 3, async (item) => {
    try {
      const html = await request("https://etenders.ge/view/" + item.id + "/", {});
      item.detail = parseEtDetail(html);
    } catch (err) {
      item.detail = {};
      console.log("et detail fail", item.id, err.message);
    }
  });

  const etTenders = etItems.map((item) => {
    const d = item.detail || {};
    const detailStatus = (d.status || "").trim();
    const status =
      detailStatus && detailStatus.length < 48 && !/Log in|მთავარი|GEO/.test(detailStatus)
        ? detailStatus
        : item.status;
    const title = item.title;
    const extra = themesFromText(title);
    const themes = [...new Set([...item.themes, ...extra])];
    return {
      source: "etenders.ge",
      kind: [...item.kinds].join(", "),
      id: "et-" + item.id,
      number: item.id,
      title,
      themes,
      cpv: "",
      status,
      ongoing: isOngoing(status),
      announced: d.announced || item.announced,
      deadline: d.bidEnd || item.deadline,
      bidStart: d.bidStart || "",
      buyer: item.buyer,
      buyerCode: "",
      amount: d.amount || "",
      type: d.type || "",
      vat: d.vat || "",
      guarantee: "",
      place: d.place || "",
      participantsNote: item.participants ? `პრეტენდენტების რაოდენობა: ${item.participants}` : "",
      bids: [],
      winners: [],
      bidsPublic: false,
      description: "",
      link: "https://etenders.ge/view/" + item.id + "/",
    };
  });

  const tenders = [...spaTenders, ...etTenders].sort((a, b) => {
    if (a.ongoing !== b.ongoing) return a.ongoing ? -1 : 1;
    return (b.announced || "").localeCompare(a.announced || "", "ka");
  });

  let previous = [];
  if (fs.existsSync(LATEST_PATH)) {
    try {
      previous = JSON.parse(fs.readFileSync(LATEST_PATH, "utf8")).tenders || [];
      fs.copyFileSync(LATEST_PATH, PREVIOUS_PATH);
    } catch {
      previous = [];
    }
  }
  const prevMap = new Map(previous.map((t) => [t.id, t]));
  const nowIds = new Set(tenders.map((t) => t.id));
  const sig = (t) =>
    [t.status, t.deadline, t.amount, (t.winners || []).map((w) => w.name + w.amount).join(";"), (t.bids || []).length].join("|");
  const changes = {
    updated: stamp.label,
    added: tenders.filter((t) => !prevMap.has(t.id)).map((t) => ({ id: t.id, title: t.title, status: t.status, link: t.link })),
    changed: tenders
      .filter((t) => prevMap.has(t.id) && sig(prevMap.get(t.id)) !== sig(t))
      .map((t) => ({
        id: t.id,
        title: t.title,
        from: prevMap.get(t.id).status,
        to: t.status,
        link: t.link,
      })),
    removed: [],
  };

  const byId = new Map((previous || []).map((tender) => [tender.id, tender]));
  for (const tender of tenders) {
    const prev = byId.get(tender.id);
    if (!prev) byId.set(tender.id, tender);
    else {
      byId.set(tender.id, {
        ...prev,
        ...tender,
        bids: tender.bids && tender.bids.length ? tender.bids : prev.bids || [],
        winners: tender.winners && tender.winners.length ? tender.winners : prev.winners || [],
        description: tender.description || prev.description || "",
      });
    }
  }
  const payload = { updated: stamp.label, updatedIso: stamp.iso, from: FROM, till: stamp.till, tenders: [...byId.values()] };
  fs.writeFileSync(LATEST_PATH, JSON.stringify(payload), "utf8");
  fs.writeFileSync(CHANGES_PATH, JSON.stringify(changes, null, 2), "utf8");
  fs.writeFileSync(HTML_PATH, render(payload, changes), "utf8");
  pushSupabase();
  console.log(
    "wrote",
    HTML_PATH,
    "tenders",
    tenders.length,
    "ongoing",
    tenders.filter((t) => t.ongoing).length,
    "added",
    changes.added.length,
    "changed",
    changes.changed.length
  );
}

function render(payload, changes) {
  const rows = payload.tenders
    .map((t) => {
      const bids =
        t.bids && t.bids.length
          ? t.bids
              .map(
                (b) =>
                  `${esc(b.name)} (${esc(b.code || "კოდი არ ჩანს")}) — ბოლო ${esc(b.lastAmount || "—")}` +
                  (b.firstAmount && b.firstAmount !== b.lastAmount ? `, პირველი ${esc(b.firstAmount)}` : "")
              )
              .join("<br>")
          : t.bidsPublic
            ? "შეთავაზება საჯაროდ ჯერ არ ჩანს"
            : "მონაწილეები და თანხები ავტორიზაციის გარეშე დახურულია" +
              (t.participantsNote ? `<br>${esc(t.participantsNote)}` : "");
      const winners =
        t.winners && t.winners.length
          ? t.winners.map((w) => `${esc(w.name)} (${esc(w.code || "—")}) — ${esc(w.amount)}`).join("<br>")
          : t.ongoing
            ? "—"
            : t.bidsPublic
              ? "გამარჯვებული ხელშეკრულება საჯაროდ არ ჩანს"
              : "საჯაროდ არ ჩანს";
      const theme = t.themes.join(", ");
      const desc = [t.description, t.place && `ადგილი: ${t.place}`, t.vat && `ფასი: ${t.vat}`, t.guarantee && `გარანტია: ${t.guarantee}`, t.type && `ტიპი: ${t.type}`]
        .filter(Boolean)
        .join("\n");
      return `<tr data-on="${t.ongoing ? "1" : "0"}" data-theme="${esc(theme)}" data-src="${esc(t.source)}" data-q="${esc(
        [t.title, t.number, t.buyer, t.buyerCode, theme, t.status, t.cpv, ...(t.bids || []).map((b) => b.name + " " + b.code)].join(" ")
      )}">
        <td><a href="${esc(t.link)}" target="_blank" rel="noopener">${esc(t.number || t.id)}</a><div class="muted">${esc(t.kind)}</div></td>
        <td>${esc(t.source)}</td>
        <td>${esc(theme)}</td>
        <td><span class="pill ${t.ongoing ? "open" : "done"}">${esc(t.status || "—")}</span></td>
        <td>${esc(t.announced || "—")}<div class="muted">ვადა ${esc(t.deadline || "—")}</div></td>
        <td>${esc(t.buyer || "—")}${t.buyerCode ? `<div class="muted">${esc(t.buyerCode)}</div>` : ""}</td>
        <td>${esc(t.amount || "—")}</td>
        <td class="bids">${bids}</td>
        <td class="bids">${winners}</td>
        <td class="cpv">${esc(t.cpv || "—")}${desc ? `<details><summary>აღწერა</summary><p>${esc(desc)}</p></details>` : ""}</td>
      </tr>`;
    })
    .join("\n");

  const ongoing = payload.tenders.filter((t) => t.ongoing).length;
  const changeBlock =
    changes.added.length + changes.changed.length + changes.removed.length === 0
      ? `<p class="note">წინა შენახულ სურათთან შედარებით ცვლილება არ არის, ან ეს პირველი შენახვაა.</p>`
      : `<ul class="changes">
          <li>ახალი: ${changes.added.length}</li>
          <li>შეცვლილი სტატუსი ან თანხა: ${changes.changed.length}</li>
          <li>აღარ ჩანს სიაში: ${changes.removed.length}</li>
        </ul>`;

  return `<!DOCTYPE html>
<html lang="ka">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ტენდერები — სტადიონი, პალეტი, პლასტმასი</title>
<style>
  :root { color-scheme: light; --ink:#1c2430; --muted:#5c6b7a; --line:#d7dee6; --paper:#f4f7f5; --card:#fff; --open:#0f6b4c; --done:#6b4a12; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: Sylfaen, "Segoe UI", sans-serif; color:var(--ink); background:var(--paper); }
  header { padding:28px 28px 12px; }
  h1 { margin:0 0 6px; font-size:28px; font-weight:700; letter-spacing:-0.02em; }
  .sub { color:var(--muted); margin:0; }
  .stats { display:flex; gap:12px; flex-wrap:wrap; padding:8px 28px 0; }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px 16px; min-width:140px; }
  .stat b { display:block; font-size:22px; }
  .stat span { color:var(--muted); font-size:13px; }
  .tools { display:flex; gap:8px; flex-wrap:wrap; padding:16px 28px; position:sticky; top:0; background:rgba(244,247,245,.94); backdrop-filter:blur(8px); z-index:2; }
  button, input { font:inherit; }
  button { border:1px solid var(--line); background:#fff; border-radius:999px; padding:7px 12px; cursor:pointer; }
  button.on { background:var(--ink); color:#fff; border-color:var(--ink); }
  input { border:1px solid var(--line); border-radius:999px; padding:8px 14px; min-width:240px; }
  .wrap { padding:0 16px 40px; overflow:auto; }
  table { width:100%; border-collapse:collapse; background:#fff; min-width:1280px; }
  th, td { border-bottom:1px solid var(--line); text-align:left; vertical-align:top; padding:10px 8px; font-size:14px; }
  th { font-size:12px; color:var(--muted); position:sticky; top:58px; background:#fff; }
  tr.hide { display:none; }
  a { color:#0b5cab; }
  .muted { color:var(--muted); font-size:12px; margin-top:3px; }
  .pill { display:inline-block; border-radius:999px; padding:2px 8px; font-size:12px; }
  .pill.open { background:#e5f6ee; color:var(--open); }
  .pill.done { background:#f8efdc; color:var(--done); }
  .bids { min-width:220px; line-height:1.45; }
  .cpv { min-width:220px; color:#334; }
  details summary { cursor:pointer; color:#0b5cab; margin-top:6px; }
  details p { white-space:pre-wrap; margin:8px 0 0; }
  .note, .changes { margin:8px 28px; color:var(--muted); }
  footer { padding:8px 28px 28px; color:var(--muted); font-size:13px; }
</style>
</head>
<body>
<header>
  <h1>სტადიონი, პალეტი, პლასტმასი</h1>
  <p class="sub">განახლდა ${esc(payload.updated)}. სახელმწიფო პორტალი: რეგისტრაცია ${esc(payload.from)} – ${esc(payload.till)}. etenders.ge: საიტის საჯარო სია.</p>
</header>
<section class="stats">
  <div class="stat"><b>${payload.tenders.length}</b><span>სულ ტენდერი</span></div>
  <div class="stat"><b>${ongoing}</b><span>მიმდინარე</span></div>
  <div class="stat"><b>${payload.tenders.length - ongoing}</b><span>დასრულებული</span></div>
  <div class="stat"><b>${payload.tenders.filter((t) => t.themes.includes("სტადიონი")).length}</b><span>სტადიონი</span></div>
  <div class="stat"><b>${payload.tenders.filter((t) => t.themes.includes("პალეტი")).length}</b><span>პალეტი</span></div>
  <div class="stat"><b>${payload.tenders.filter((t) => t.themes.includes("პლასტმასი")).length}</b><span>პლასტმასი</span></div>
</section>
${changeBlock}
<div class="tools">
  <button type="button" class="on" data-f="all">ყველა</button>
  <button type="button" data-f="open">მიმდინარე</button>
  <button type="button" data-f="done">დასრულებული</button>
  <button type="button" data-theme="სტადიონი">სტადიონი</button>
  <button type="button" data-theme="პალეტი">პალეტი</button>
  <button type="button" data-theme="პლასტმასი">პლასტმასი</button>
  <button type="button" data-src="tenders.procurement.gov.ge">სახელმწიფო</button>
  <button type="button" data-src="etenders.ge">etenders.ge</button>
  <input id="q" placeholder="ძებნა კომპანიით, კოდით, ნომრით">
</div>
<div class="wrap">
<table>
<thead>
<tr>
  <th>ნომერი</th><th>საიტი</th><th>თემა</th><th>სტატუსი</th><th>თარიღი</th><th>შემსყიდველი</th><th>თანხა</th><th>მონაწილეები და შეთავაზება</th><th>გამარჯვებული</th><th>კლასიფიკატორი</th>
</tr>
</thead>
<tbody id="tb">
${rows}
</tbody>
</table>
</div>
<footer>
  სახელმწიფო ტენდერზე მონაწილის საიდენტიფიკაციო კოდი და შეთავაზებული თანხა საჯაროა, როცა შეთავაზება უკვე შეტანილია.
  etenders.ge კომერციულ ტენდერზე მონაწილის სახელი, კოდი და თანხა სტუმარს არ უჩანს.
  სკამებისა და ყუთების კლასიფიკატორიდან დარჩა მხოლოდ ის ჩანაწერი, სადაც ტექსტში პლასტმასი ან სტადიონი წერია.
</footer>
<script>
const buttons = [...document.querySelectorAll(".tools button")];
const q = document.getElementById("q");
const state = { f:"all", theme:"", src:"", q:"" };
function apply() {
  const query = state.q.trim().toLowerCase();
  for (const tr of document.querySelectorAll("#tb tr")) {
    let ok = true;
    if (state.f === "open") ok = tr.dataset.on === "1";
    if (state.f === "done") ok = tr.dataset.on === "0";
    if (state.theme && !tr.dataset.theme.includes(state.theme)) ok = false;
    if (state.src && tr.dataset.src !== state.src) ok = false;
    if (query && !tr.dataset.q.toLowerCase().includes(query)) ok = false;
    tr.classList.toggle("hide", !ok);
  }
}
for (const b of buttons) {
  b.addEventListener("click", () => {
    if (b.dataset.f) {
      state.f = state.f === b.dataset.f && b.dataset.f !== "all" ? "all" : b.dataset.f;
      buttons.filter(x => x.dataset.f).forEach(x => x.classList.toggle("on", x.dataset.f === state.f));
    } else if (b.dataset.theme) {
      state.theme = state.theme === b.dataset.theme ? "" : b.dataset.theme;
      buttons.filter(x => x.dataset.theme).forEach(x => x.classList.toggle("on", x.dataset.theme === state.theme));
    } else if (b.dataset.src) {
      state.src = state.src === b.dataset.src ? "" : b.dataset.src;
      buttons.filter(x => x.dataset.src).forEach(x => x.classList.toggle("on", x.dataset.src === state.src));
    }
    apply();
  });
}
q.addEventListener("input", () => { state.q = q.value; apply(); });
</script>
</body>
</html>`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
