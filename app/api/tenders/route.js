import fs from "fs";
import path from "path";
import { haystackOf, matches, normalize } from "../../../lib/search.js";

export const dynamic = "force-dynamic";

function nextTbilisiMorning(now = new Date()) {
  const local = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  let year = local.getUTCFullYear();
  let month = local.getUTCMonth();
  let day = local.getUTCDate();
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (minutes >= 8 * 60) {
    const next = new Date(Date.UTC(year, month, day + 1));
    year = next.getUTCFullYear();
    month = next.getUTCMonth();
    day = next.getUTCDate();
  }
  return `${String(day).padStart(2, "0")}.${String(month + 1).padStart(2, "0")}.${year} 08:00 (თბილისი)`;
}

let cache;

function load() {
  if (!cache) {
    const file = path.join(process.cwd(), "data", "latest.json");
    cache = JSON.parse(fs.readFileSync(file, "utf8"));
    const subjectsPath = path.join(process.cwd(), "data", "subjects.json");
    if (fs.existsSync(subjectsPath)) {
      const subjects = JSON.parse(fs.readFileSync(subjectsPath, "utf8"));
      for (const tender of cache.tenders || []) {
        const text = subjects[tender.id];
        if (text && (!tender.description || tender.description.length < text.length)) tender.description = text;
      }
    }
  }
  return cache;
}

function parseDate(value) {
  const match = String(value || "").match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  if (!match) return 0;
  return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
}

function parseAmount(value) {
  const number = Number(String(value || "").replace(/[^\d.]/g, ""));
  return Number.isFinite(number) ? number : 0;
}

const haystacks = new WeakMap();

function textOf(tender) {
  let hay = haystacks.get(tender);
  if (hay) return hay;
  hay = haystackOf(tender);
  haystacks.set(tender, hay);
  return hay;
}

function valueOf(tender, key) {
  if (key === "number") return tender.number || "";
  if (key === "source") return tender.source || "";
  if (key === "theme") return (tender.themes || []).join(", ");
  if (key === "status") return tender.status || "";
  if (key === "date") return tender.announced || "";
  if (key === "buyer") return tender.buyer || "";
  if (key === "amount") return tender.amount || "";
  if (key === "participants") return (tender.bids || []).map((bid) => bid.name).join(", ") || tender.participantsNote || "";
  if (key === "winner") return (tender.winners || []).map((winner) => winner.name).join(", ");
  return "";
}

function amountNumber(value) {
  let text = String(value || "").replace(/(\d)[\s\u00a0`'’](?=\d)/g, "$1");
  while (/\d,\d{3}(?!\d)/.test(text)) text = text.replace(/(\d),(\d{3})(?!\d)/, "$1$2");
  const match = text.match(/\d+(?:[.,]\d+)?/);
  return match ? Number(match[0].replace(",", ".")) : null;
}

function inputDate(value, endOfDay) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return endOfDay ? time + 86399999 : time;
}

const FIELD_TEXT = {
  number: (t) => [t.number, t.id],
  theme: (t) => [(t.themes || []).join(" "), t.title, t.description, t.cpv],
  status: (t) => [t.status],
  buyer: (t) => [t.buyer, t.buyerCode],
  participants: (t) => [(t.bids || []).map((bid) => [bid.name, bid.code].join(" ")).join(" "), t.participantsNote],
  winner: (t) => [(t.winners || []).map((winner) => [winner.name, winner.code].join(" ")).join(" ")],
};

const fieldCache = new WeakMap();

function fieldText(tender, key) {
  let entry = fieldCache.get(tender);
  if (!entry) {
    entry = {};
    fieldCache.set(tender, entry);
  }
  if (entry[key] === undefined) entry[key] = normalize(FIELD_TEXT[key](tender).filter(Boolean).join(" "));
  return entry[key];
}

// "a b" = both words, "a, b" = either one.
function fieldMatches(text, query) {
  const options = String(query || "").split(/[,;]/).map((part) => part.trim()).filter(Boolean);
  if (!options.length) return true;
  return options.some((option) => matches(text, option));
}

function advancedFrom(params) {
  const adv = {
    fields: {},
    source: params.get("f_source") || "",
    from: inputDate(params.get("from"), false),
    to: inputDate(params.get("to"), true),
    amin: params.get("amin") !== null && params.get("amin") !== "" ? Number(params.get("amin")) : null,
    amax: params.get("amax") !== null && params.get("amax") !== "" ? Number(params.get("amax")) : null,
  };
  for (const key of Object.keys(FIELD_TEXT)) {
    const value = normalize(params.get("f_" + key) || "");
    if (value) adv.fields[key] = value;
  }
  if (!Number.isFinite(adv.amin)) adv.amin = null;
  if (!Number.isFinite(adv.amax)) adv.amax = null;
  adv.active =
    Object.keys(adv.fields).length > 0 ||
    adv.source === "state" ||
    adv.source === "etenders" ||
    adv.from !== null ||
    adv.to !== null ||
    adv.amin !== null ||
    adv.amax !== null;
  return adv;
}

function advancedMatch(tender, adv) {
  if (adv.source === "etenders" && tender.source !== "etenders.ge") return false;
  if (adv.source === "state" && tender.source === "etenders.ge") return false;
  if (adv.from !== null || adv.to !== null) {
    const time = parseDate(tender.announced);
    if (!time) return false;
    if (adv.from !== null && time < adv.from) return false;
    if (adv.to !== null && time > adv.to) return false;
  }
  if (adv.amin !== null || adv.amax !== null) {
    const amount = amountNumber(tender.amount);
    if (amount === null) return false;
    if (adv.amin !== null && amount < adv.amin) return false;
    if (adv.amax !== null && amount > adv.amax) return false;
  }
  for (const [key, query] of Object.entries(adv.fields)) {
    if (!fieldMatches(fieldText(tender, key), query)) return false;
  }
  return true;
}

const SORTS = {
  date: "announced_on",
  amount: "amount_value",
  number: "number",
  source: "source",
  theme: "theme",
  status: "status",
  buyer: "buyer",
  winner: "winner_name",
};

async function supabaseRead(request) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!base || !key) return null;
  const params = new URL(request.url).searchParams;
  const q = (params.get("q") || "").trim().toLowerCase().replace(/[%,()*]/g, " ");
  const mode = params.get("mode") || "all";
  const sort = SORTS[params.get("sort")] || "announced_on";
  const dir = params.get("dir") === "asc" ? "asc" : "desc";
  const page = Math.max(1, Number(params.get("page") || 1));
  const filters = [];
  if (mode === "open") filters.push("ongoing=eq.true");
  else if (mode === "done") filters.push("ongoing=eq.false");
  for (const word of q.trim().split(/\s+/).filter(Boolean)) {
    const folded = word.replace(/(ებისა|ებში|ებზე|ების|ები|ისა|ის|ით|ზე|ში|სა|ს|ი)$/u, "");
    const stem = folded.length >= 4 ? folded : word;
    filters.push("haystack=ilike.*" + encodeURIComponent(stem) + "*");
  }
  const filter = filters.length ? "&" + filters.join("&") : "";
  const headers = { apikey: key, Authorization: "Bearer " + key, Prefer: "count=exact" };
  async function count(extra) {
    const res = await fetch(base + "/rest/v1/tenders?select=id&limit=1" + extra, { headers });
    if (!res.ok) return null;
    const total = Number((res.headers.get("content-range") || "").split("/")[1]);
    return Number.isFinite(total) ? total : null;
  }
  const all = await count("");
  if (all === null) return null;
  const ongoing = (await count("&ongoing=eq.true")) || 0;
  const order = "&order=" + sort + "." + dir + ".nullslast";
  if (params.get("format") === "csv") {
    const header = ["ნომერი", "საიტი", "თემა", "სტატუსი", "გამოცხადება", "ვადა", "შემსყიდველი", "თანხა", "მონაწილეები", "გამარჯვებული", "ტელეფონი", "ელფოსტა", "ბმული", "კატეგორია"];
    const lines = [header.join(",")];
    for (let offset = 0; offset < 100000; offset += 1000) {
      const res = await fetch(base + "/rest/v1/tenders?select=payload" + filter + order + "&limit=1000&offset=" + offset, { headers });
      if (!res.ok) return null;
      const chunk = await res.json();
      for (const row of chunk) {
        const tender = row.payload;
        const winner = (tender.winners || [])[0] || {};
        lines.push(
          [
            tender.number,
            tender.source,
            (tender.themes || []).join("; "),
            tender.status,
            tender.announced,
            tender.deadline,
            tender.buyer,
            tender.amount,
            (tender.bids || []).map((bid) => bid.name).join("; ") || tender.participantsNote || "",
            (tender.winners || []).map((item) => item.name).join("; "),
            winner.phone || "",
            winner.email || "",
            tender.link,
            tender.cpv || tender.title || "",
          ]
            .map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`)
            .join(",")
        );
      }
      if (chunk.length < 1000) break;
    }
    return new Response("\uFEFF" + lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=tenderebi.csv",
      },
    });
  }
  const total = await count(filter);
  const start = (page - 1) * 60;
  const res = await fetch(base + "/rest/v1/tenders?select=payload,synced_at" + filter + order + "&limit=60&offset=" + start, { headers });
  if (!res.ok || total === null) return null;
  const data = await res.json();
  const updated = data.reduce((latest, row) => (row.synced_at > latest ? row.synced_at : latest), "");
  return Response.json({
    total,
    all,
    ongoing,
    updated,
    nextUpdate: nextTbilisiMorning(),
    page,
    pages: Math.max(1, Math.ceil(total / 60)),
    rows: data.map((row) => row.payload),
  });
}

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const q = normalize(params.get("q") || "");
  const adv = advancedFrom(params);
  if (!q && !adv.active) {
    try {
      const live = await supabaseRead(request);
      if (live) return live;
    } catch (err) {
      console.error(err);
    }
  }
  const mode = params.get("mode") || "all";
  const sort = params.get("sort") || "date";
  const dir = params.get("dir") === "asc" ? 1 : -1;
  const page = Math.max(1, Number(params.get("page") || 1));
  const size = 60;
  const data = load();
  let rows = data.tenders || [];
  if (mode === "open") rows = rows.filter((tender) => tender.ongoing);
  else if (mode === "done") rows = rows.filter((tender) => !tender.ongoing);
  if (q) rows = rows.filter((tender) => fieldMatches(textOf(tender), q));
  if (adv.active) rows = rows.filter((tender) => advancedMatch(tender, adv));
  rows = rows.slice().sort((a, b) => {
    if (sort === "date") return (parseDate(a.announced) - parseDate(b.announced)) * dir;
    if (sort === "amount") return ((amountNumber(a.amount) || 0) - (amountNumber(b.amount) || 0)) * dir;
    return valueOf(a, sort).localeCompare(valueOf(b, sort), "ka") * dir;
  });
  const start = (page - 1) * size;
  if (params.get("format") === "csv") {
    const header = ["ნომერი", "საიტი", "თემა", "სტატუსი", "გამოცხადება", "ვადა", "შემსყიდველი", "თანხა", "მონაწილეები", "გამარჯვებული", "ტელეფონი", "ელფოსტა", "ბმული", "კატეგორია"];
    const lines = [header.join(",")];
    for (const tender of rows) {
      const winner = (tender.winners || [])[0] || {};
      lines.push(
        [
          tender.number,
          tender.source,
          (tender.themes || []).join("; "),
          tender.status,
          tender.announced,
          tender.deadline,
          tender.buyer,
          tender.amount,
          (tender.bids || []).map((bid) => bid.name).join("; ") || tender.participantsNote || "",
          (tender.winners || []).map((item) => item.name).join("; "),
          winner.phone || "",
          winner.email || "",
          tender.link,
          tender.cpv || tender.title || "",
        ]
          .map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`)
          .join(",")
      );
    }
    return new Response("\uFEFF" + lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=tenderebi.csv",
      },
    });
  }
  return Response.json({
    total: rows.length,
    all: (data.tenders || []).length,
    ongoing: (data.tenders || []).filter((tender) => tender.ongoing).length,
    updated: data.updated || "",
    nextUpdate: nextTbilisiMorning(),
    page,
    pages: Math.max(1, Math.ceil(rows.length / size)),
    rows: rows.slice(start, start + size),
  });
}
