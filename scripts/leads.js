/**
 * Collects who won, for how much and how to reach them, for recent state tenders.
 * Also saves the bidders while a winner is chosen but the contract is not published yet.
 */
const path = require("path");
const { loadArchive, saveArchive } = require("../lib/archive.cjs");
const { CHOSEN, SIGNED, dayOf, daysAgo } = require("../lib/leads.cjs");

const ROOT = path.join(__dirname, "..");
const API = "https://tenders.procurement.gov.ge/public/library/controller.php?action=";
const UA = "Mozilla/5.0 (compatible; TenderWatch/1.0)";
const LOOK_BACK_DAYS = 180;
const LIMIT = Number(process.env.LEADS_LIMIT) || 4000;
const BUDGET_MS = 45 * 60 * 1000;

function strip(html) {
  return String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

function parseBids(html) {
  const rows = [];
  for (const part of html.split(/<tr[^>]*id="B\d+"/).slice(1)) {
    const orgId = (part.match(/ShowProfile\((\d+)\)/) || [])[1];
    const name = strip((part.match(/<span class="color-1">([\s\S]*?)<\/span>/) || [])[1]);
    if (!orgId || !name) continue;
    const cells = [...part.matchAll(/<td class="[^"]*">([\s\S]*?)<\/td>/g)].map((match) => match[1]);
    const price = (cell) => strip(String(cell || "").split(/<br/)[0]).replace(/`/g, "");
    rows.push({ orgId, name, lastAmount: price(cells[1]), firstAmount: price(cells[2]), time: strip((String(cells[1]).match(/class="date">([^<]*)/) || [])[1]) });
  }
  return rows;
}

function parseContracts(html) {
  const found = [];
  for (const part of html.split(/ShowProfile\(/).slice(1)) {
    if (!part.includes("ნომერი/თანხა")) continue;
    found.push({
      orgId: (part.match(/^(\d+)/) || [])[1],
      name: strip((part.match(/<strong>([\s\S]*?)<\/strong>/) || [])[1]),
      amount: strip((part.match(/ნომერი\/თანხა:[^<]*\/\s*([^<\/]+)/) || [])[1]),
      period: strip((part.match(/ხელშეკრულება ძალაშია:\s*([^<]*)/) || [])[1]),
      signed: strip((part.match(/class="date">([^<]*)/) || [])[1]).slice(0, 10),
    });
  }
  return found;
}

function parseProfile(html) {
  const field = (label) => strip((html.match(new RegExp(label + "\\s*</td>\\s*<td[^>]*>([\\s\\S]*?)</td>")) || [])[1]);
  const code = field("საიდენტიფიკაციო კოდი");
  return {
    // For sole traders this is a personal ID number (11 digits), which must not be collected.
    code: /^\d{9}$/.test(code) ? code : "",
    phone: field("ტელეფონი"),
    email: strip((html.match(/mailto:([^"'>]+)/) || [])[1]),
    address: field("მისამართი"),
  };
}

async function get(url) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.text();
    } catch (err) {
      last = err;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  throw last;
}

const profiles = new Map();

/** Company card. Each company is requested once per run, even when it is in many tenders. */
function profile(orgId) {
  if (!profiles.has(orgId)) {
    profiles.set(orgId, get(API + "profile&org_id=" + orgId).then(parseProfile).catch((err) => {
      profiles.delete(orgId);
      throw err;
    }));
  }
  return profiles.get(orgId);
}

async function withContacts({ orgId, ...item }) {
  const contact = Object.entries(await profile(orgId)).filter(([, value]) => value);
  return { ...item, ...Object.fromEntries(contact) };
}

async function collect(tender) {
  const id = tender.id.slice(4);
  const contracts = parseContracts(await get(API + "agency_docs&app_id=" + id));
  if (contracts.length) {
    const winners = [];
    for (const contract of contracts) if (!winners.some((item) => item.orgId === contract.orgId)) winners.push(contract);
    tender.winners = await Promise.all(winners.map(withContacts));
  }
  if (!(tender.bids || []).some((bid) => bid.phone)) {
    const bids = parseBids(await get(API + "app_bids&app_id=" + id));
    if (bids.length) tender.bids = await Promise.all(bids.map(withContacts));
    // With one bidder and a chosen winner there is nobody else it could be.
    if (CHOSEN.has(tender.status) && bids.length === 1 && !(tender.winners || []).length) tender.winners = [{ ...tender.bids[0], amount: tender.bids[0].lastAmount, lastAmount: undefined, firstAmount: undefined, time: undefined }];
  }
  if (contracts.length || tender.status === SIGNED) tender.leadChecked = "1";
}

async function main() {
  const payload = loadArchive(ROOT);
  const now = Date.now();
  const targets = payload.tenders
    .filter((tender) => tender.id.startsWith("spa-") && !tender.leadChecked && (CHOSEN.has(tender.status) || tender.status === SIGNED) && daysAgo(tender.announced, now) <= LOOK_BACK_DAYS)
    .sort((a, b) => CHOSEN.has(b.status) - CHOSEN.has(a.status) || dayOf(b.announced) - dayOf(a.announced))
    .slice(0, LIMIT);
  console.log("leads to check", targets.length);
  let done = 0;
  let failed = 0;
  let cursor = 0;
  async function worker() {
    while (cursor < targets.length && Date.now() - now < BUDGET_MS) {
      const tender = targets[cursor++];
      try {
        await collect(tender);
        done++;
      } catch (err) {
        failed++;
        if (failed <= 10) console.log("fail", tender.id, err.message);
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  if (done) saveArchive(ROOT, payload);
  console.log("checked", done, "failed", failed, "companies", profiles.size);
  if (targets.length && !done) process.exit(1);
}

module.exports = { parseBids, parseContracts, parseProfile };

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
