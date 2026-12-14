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

async function get(url, jar) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Cookie: jar.header() } });
  jar.store(res);
  return res.text();
}

function strip(html) {
  return String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function contracts(html) {
  const found = [];
  for (const block of html.match(/<!--[\s\S]*?-->/g) || []) {
    if (!block.includes("ნომერი/თანხა")) continue;
    const re = /ShowProfile\((\d+)\)[\s\S]{0,160}?<strong>([^<]+)<\/strong>/g;
    let match;
    while ((match = re.exec(block))) found.push({ orgId: match[1], name: strip(match[2]) });
  }
  return found;
}

async function profile(jar, orgId, cache) {
  if (cache.has(orgId)) return cache.get(orgId);
  const html = await get(SPA + "library/controller.php?action=profile&org_id=" + orgId, jar);
  const field = (label) => strip((html.match(new RegExp(label + "</td>\\s*<td>([^<]*)")) || [])[1]);
  const info = {
    name: strip((html.match(/<br\s*\/?>\s*<strong>([^<]+)<\/strong>/) || [])[1]),
    code: field("საიდენტიფიკაციო კოდი"),
    phone: field("ტელეფონი"),
    email: strip((html.match(/mailto:([^"]+)/) || [])[1]),
    address: field("მისამართი"),
  };
  cache.set(orgId, info);
  return info;
}

async function pool(items, size, fn) {
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) await fn(items[cursor++]);
  }
  await Promise.all(Array.from({ length: size }, worker));
}

async function main() {
  const payload = JSON.parse(fs.readFileSync(LATEST, "utf8"));
  const targets = payload.tenders.filter(
    (tender) => String(tender.id).startsWith("spa-") && (tender.winners || []).length && !(tender.winners[0] || {}).phone
  );
  console.log("contacts", targets.length);
  const jar = new Jar();
  await get(SPA + "?lang=ge", jar);
  const cache = new Map();
  let filled = 0;
  await pool(targets, 4, async (tender) => {
    try {
      const html = await get(SPA + "library/controller.php?action=agency_docs&app_id=" + tender.id.slice(4), jar);
      for (const contract of contracts(html)) {
        const info = await profile(jar, contract.orgId, cache);
        const winner = (tender.winners || []).find((item) => item.code === info.code || item.name === info.name || item.name === contract.name);
        if (!winner) continue;
        winner.phone = info.phone || winner.phone || "";
        winner.email = info.email || winner.email || "";
        winner.address = info.address || winner.address || "";
        if (!winner.code) winner.code = info.code;
        filled++;
      }
    } catch (err) {
      console.log("fail", tender.id, err.message);
    }
  });
  fs.writeFileSync(LATEST, JSON.stringify(payload));
  console.log("filled", filled, "profiles", cache.size);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
