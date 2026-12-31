import fs from "fs";
import path from "path";
import zlib from "zlib";
import { haystackOf, matches, normalize } from "../../../lib/search.js";
import { applyColumnFilters, columnFilters, FILTER_KEYS, listValues } from "../../../lib/columns.js";

export const dynamic = "force-dynamic";

// The refresh runs every night at 00:00 Tbilisi time, so the next one is always tomorrow's midnight.
function nextTbilisiMorning(now = new Date()) {
  const local = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  const next = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1));
  return `${String(next.getUTCDate()).padStart(2, "0")}.${String(next.getUTCMonth() + 1).padStart(2, "0")}.${next.getUTCFullYear()} 00:00 (თბილისი)`;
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

function people(list) {
  return (list || []).map((item) => [item.name, item.code].join(" ")).join(" ");
}

// A winner always took part, so participants also covers winners.
const FIELD_TEXT = {
  number: (t) => [t.number, t.id],
  theme: (t) => [(t.themes || []).join(" "), t.title, t.description, t.cpv],
  status: (t) => [t.status],
  buyer: (t) => [t.buyer, t.buyerCode],
  participants: (t) => [people(t.bids), people(t.winners)],
  winner: (t) => [people(t.winners)],
  company: (t) => [t.buyer, t.buyerCode, people(t.bids), people(t.winners)],
};

const COMPANY_FIELDS = new Set(["buyer", "participants", "winner", "company"]);

// Legal forms are written inconsistently in the sources, so they are not required to match.
const LEGAL_FORMS = new Set(["შპს", "სს", "იმ", "იმ-", "ფპ", "ააიპ", "სსიპ", "ა(ა)იპ", "კს", "სპს", "ltd", "llc", "inc", "jsc"]);

function fold(value) {
  return normalize(
    String(value || "")
      .replace(/&quot;|&amp;|&#39;|&laquo;|&raquo;/gi, " ")
      .replace(/(^|\s)([იფ])[./]\s?([მპ])\.?(?=\s|$)/g, "$1$2$3")
      .replace(/[„“”"'«»`´‘’,.:;!?()\[\]{}<>\/\\|*+=_]/g, " ")
  );
}

function companyQuery(option) {
  const tokens = fold(option).split(" ").filter(Boolean);
  const kept = tokens.filter((token) => !LEGAL_FORMS.has(token) && token.length > 1);
  return (kept.length ? kept : tokens).join(" ");
}

const fieldCache = new WeakMap();

function fieldText(tender, key) {
  let entry = fieldCache.get(tender);
  if (!entry) {
    entry = {};
    fieldCache.set(tender, entry);
  }
  if (entry[key] === undefined) {
    const raw = FIELD_TEXT[key](tender).filter(Boolean).join(" ");
    entry[key] = COMPANY_FIELDS.has(key) ? fold(raw) : normalize(raw);
  }
  return entry[key];
}

// "a b" = both words, "a, b" = either one.
function fieldMatches(text, query) {
  const options = String(query || "").split(/[,;]/).map((part) => part.trim()).filter(Boolean);
  if (!options.length) return true;
  return options.some((option) => matches(text, option));
}

// Statuses come from a fixed list, so they match exactly (plus spelling variants the sources use).
function statusMatches(status, query) {
  const value = normalize(status);
  return String(query || "")
    .split(/[,;]/)
    .map((part) => normalize(part))
    .filter(Boolean)
    .some((option) =>
      value === option ||
      value === option + "ა" ||
      value === "ტენდერი " + option ||
      value === option.replace("წინადადებების", "წინადადების")
    );
}

function companyMatches(text, query) {
  const options = String(query || "").split(/[,;]/).map(companyQuery).filter(Boolean);
  if (!options.length) return true;
  return options.some((option) => matches(text, option));
}

let nameIndex;

function namesFor(kind) {
  if (!nameIndex) {
    nameIndex = { buyer: new Map(), participants: new Map(), winner: new Map() };
    const add = (map, name) => {
      const clean = String(name || "").replace(/&quot;/g, '"').trim();
      if (!clean || /^\d+$/.test(clean)) return;
      map.set(clean, (map.get(clean) || 0) + 1);
    };
    for (const tender of load().tenders || []) {
      add(nameIndex.buyer, tender.buyer);
      for (const bid of tender.bids || []) add(nameIndex.participants, bid.name);
      for (const winner of tender.winners || []) {
        add(nameIndex.winner, winner.name);
        add(nameIndex.participants, winner.name);
      }
    }
    for (const key of Object.keys(nameIndex)) {
      nameIndex[key] = [...nameIndex[key].entries()].map(([name, count]) => ({ name, count, folded: fold(name) })).sort((a, b) => b.count - a.count);
    }
  }
  return nameIndex[kind] || [];
}

function suggest(kind, term) {
  const query = companyQuery(term);
  if (!query) return [];
  const out = [];
  for (const item of namesFor(kind)) {
    if (matches(item.folded, query)) out.push(item.name);
    if (out.length >= 25) break;
  }
  return out;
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
    if (key === "status") {
      if (!statusMatches(tender.status, query)) return false;
      continue;
    }
    const text = fieldText(tender, key);
    if (!(COMPANY_FIELDS.has(key) ? companyMatches(text, query) : fieldMatches(text, query))) return false;
  }
  return true;
}

const EXPORT_HEADER = ["ნომერი", "საიტი", "თემა", "სტატუსი", "გამოცხადება", "ვადა", "შემსყიდველი", "თანხა", "თანხა (რიცხვი)", "მონაწილეები", "გამარჯვებული", "ტელეფონი", "ელფოსტა", "ბმული", "კატეგორია", "აღწერა"];

function clean(value) {
  return String(value ?? "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function exportRow(tender) {
  const winner = (tender.winners || [])[0] || {};
  return [
    tender.number,
    tender.source,
    (tender.themes || []).join("; "),
    tender.status,
    tender.announced,
    tender.deadline,
    clean(tender.buyer),
    tender.amount,
    amountNumber(tender.amount),
    clean((tender.bids || []).map((bid) => bid.name).join("; ") || tender.participantsNote || ""),
    clean((tender.winners || []).map((item) => item.name).join("; ")),
    winner.phone || "",
    winner.email || "",
    tender.link,
    tender.cpv || tender.title || "",
    clean(tender.description || ""),
  ];
}

// Exports are streamed: Vercel caps plain function responses at 4.5 MB, streams are not capped.
function streamed(body) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
  const size = 256 * 1024;
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array(bytes.subarray(offset, offset + size)));
      offset += size;
    },
  });
}

function csvResponse(tenders) {
  const lines = [EXPORT_HEADER.join(",")];
  for (const tender of tenders) {
    lines.push(exportRow(tender).map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(","));
  }
  return new Response(streamed("\uFEFF" + lines.join("\n")), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=tenderebi.csv",
    },
  });
}

// Minimal .xlsx writer (zip of a few XML files), so no extra package is needed.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, "utf8");
    const packed = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function xml(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnName(index) {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

const XLSX_WIDTHS = [16, 12, 16, 24, 16, 16, 36, 18, 14, 36, 32, 16, 24, 40, 40, 60];

function xlsxResponse(tenders) {
  const rows = [EXPORT_HEADER, ...tenders.map(exportRow)];
  const body = rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = columnName(c) + (r + 1);
          if (r > 0 && typeof value === "number" && Number.isFinite(value)) return `<c r="${ref}" s="2"><v>${value}</v></c>`;
          if (value === null || value === undefined || value === "") return "";
          return `<c r="${ref}" t="inlineStr"${r === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const last = columnName(EXPORT_HEADER.length - 1) + rows.length;
  const cols = XLSX_WIDTHS.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
  const files = [
    { name: "[Content_Types].xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="ტენდერები" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'ტენდერები'!$A$1:$${columnName(EXPORT_HEADER.length - 1)}$${rows.length}</definedName></definedNames></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: "xl/styles.xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Sylfaen"/></font><font><b/><sz val="11"/><name val="Sylfaen"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF5"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf xfId="0" numFmtId="164" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    { name: "xl/worksheets/sheet1.xml", data: sheet },
  ];
  return new Response(streamed(zip(files)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": "attachment; filename=tenderebi.xlsx",
    },
  });
}

function html(value) {
  return clean(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const PRINT_LIMIT = 3000;

function printResponse(tenders, summary) {
  const shown = tenders.slice(0, PRINT_LIMIT);
  const rows = shown
    .map((t) => {
      const theme = t.description || t.title || (t.themes || []).join(", ");
      const participants = (t.bids || []).map((bid) => bid.name).join(", ") || t.participantsNote || "";
      const winners = (t.winners || []).map((item) => item.name).join(", ");
      return `<tr><td>${html(t.number)}</td><td>${t.source === "etenders.ge" ? "etenders.ge" : "სახელმწიფო"}</td><td>${html(theme)}</td><td>${html(t.status)}</td><td>${html(t.announced)}</td><td>${html(t.deadline)}</td><td>${html(t.buyer)}</td><td class="num">${html(t.amount)}</td><td>${html(participants)}</td><td>${html(winners)}</td></tr>`;
    })
    .join("");
  const more = tenders.length > shown.length ? `<p class="note">დასაბეჭდად ნაჩვენებია პირველი ${shown.length} ჩანაწერი ${tenders.length}-დან. სრული სიისთვის გამოიყენე Excel.</p>` : "";
  const page = `<!doctype html><html lang="ka"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ტენდერები — ბეჭდვა</title><style>
@page { size: A4 landscape; margin: 10mm; }
body { font-family: Sylfaen, "Segoe UI", sans-serif; color: #1c2430; margin: 16px; background: #fff; }
h1 { font-size: 18px; margin: 0 0 4px; }
p { margin: 0 0 8px; font-size: 12px; color: #5d6b78; }
.bar { display: flex; gap: 8px; margin: 8px 0 12px; }
.bar button { border: 1px solid #e1e6eb; background: #fff; border-radius: 8px; padding: 6px 12px; font: inherit; cursor: pointer; }
table { width: 100%; border-collapse: collapse; font-size: 10px; }
th, td { border: 1px solid #d5dbe1; padding: 3px 4px; text-align: left; vertical-align: top; word-break: break-word; }
th { background: #eef2f6; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
td.num { white-space: nowrap; }
.note { color: #6d5420; }
@media print { .bar { display: none; } body { margin: 0; } }
</style></head><body>
<h1>ტენდერები</h1>
<p>${html(summary)} · ჩანაწერი: ${tenders.length} · დაბეჭდილია: ${new Date().toLocaleString("ka-GE", { timeZone: "Asia/Tbilisi" })}</p>
${more}
<div class="bar"><button onclick="window.print()">ბეჭდვა</button><button onclick="window.close()">დახურვა</button></div>
<table><thead><tr><th>ნომერი</th><th>საიტი</th><th>თემა</th><th>სტატუსი</th><th>გამოცხადება</th><th>ვადა</th><th>შემსყიდველი</th><th>თანხა</th><th>მონაწილეები</th><th>გამარჯვებული</th></tr></thead><tbody>${rows}</tbody></table>
<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 300); });</script>
</body></html>`;
  return new Response(streamed(page), { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

const FILTER_LABELS = {
  q: "ძებნა",
  f_company: "კომპანია",
  f_number: "ნომერი",
  f_theme: "თემა",
  f_status: "სტატუსი",
  f_buyer: "შემსყიდველი",
  f_participants: "მონაწილე",
  f_winner: "გამარჯვებული",
  f_source: "საიტი",
  from: "დან",
  to: "მდე",
  amin: "თანხა დან",
  amax: "თანხა მდე",
};

function filterSummary(params) {
  const parts = [];
  const mode = params.get("mode");
  if (mode === "open") parts.push("მიმდინარე");
  else if (mode === "done") parts.push("დასრულებული");
  for (const [key, label] of Object.entries(FILTER_LABELS)) {
    const value = (params.get(key) || "").trim();
    if (value) parts.push(label + ": " + value);
  }
  const names = { number: "ნომერი", source: "საიტი", theme: "თემა", status: "სტატუსი", date: "თარიღი", buyer: "შემსყიდველი", amount: "თანხა", participants: "მონაწილეები", winner: "გამარჯვებული" };
  const filtered = columnFilters(params).map(({ key, term }) => names[key] + (term ? ` („${term}“)` : ""));
  if (filtered.length) parts.push("სვეტების ფილტრი: " + filtered.join(", "));
  return parts.length ? "ფილტრი — " + parts.join("; ") : "ყველა ტენდერი";
}

function exportResponse(format, tenders, params) {
  if (format === "xlsx") return xlsxResponse(tenders);
  if (format === "print") return printResponse(tenders, filterSummary(params));
  return csvResponse(tenders);
}

const EXPORT_FORMATS = new Set(["csv", "xlsx", "print"]);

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
  const format = params.get("format");
  if (EXPORT_FORMATS.has(format)) {
    const tenders = [];
    for (let offset = 0; offset < 100000; offset += 1000) {
      const res = await fetch(base + "/rest/v1/tenders?select=payload" + filter + order + "&limit=1000&offset=" + offset, { headers });
      if (!res.ok) return null;
      const chunk = await res.json();
      for (const row of chunk) tenders.push(row.payload);
      if (chunk.length < 1000) break;
    }
    return exportResponse(format, tenders, params);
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

const columnTools = { amountNumber, fold, companyQuery, themeText: (tender) => fieldText(tender, "theme") };

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  if (params.get("suggest")) {
    return Response.json({ names: suggest(params.get("suggest"), params.get("term") || "") });
  }
  const q = normalize(params.get("q") || "");
  const adv = advancedFrom(params);
  const valuesKey = FILTER_KEYS.includes(params.get("values")) ? params.get("values") : "";
  const filters = columnFilters(params).filter((filter) => filter.key !== valuesKey);
  if (!q && !adv.active && !filters.length && !valuesKey) {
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
  if (q) rows = rows.filter((tender) => fieldMatches(textOf(tender), q) || companyMatches(fieldText(tender, "company"), q));
  if (adv.active) rows = rows.filter((tender) => advancedMatch(tender, adv));
  rows = applyColumnFilters(rows, filters, columnTools);
  if (valuesKey) {
    const ticked = new Set((params.get("ticked") || "").split("."));
    return Response.json(listValues(rows, valuesKey, params.get("term") || "", ticked, columnTools));
  }
  rows = rows.slice().sort((a, b) => {
    if (sort === "date") return (parseDate(a.announced) - parseDate(b.announced)) * dir;
    if (sort === "amount") return ((amountNumber(a.amount) || 0) - (amountNumber(b.amount) || 0)) * dir;
    return valueOf(a, sort).localeCompare(valueOf(b, sort), "ka") * dir;
  });
  const start = (page - 1) * size;
  const format = params.get("format");
  if (EXPORT_FORMATS.has(format)) return exportResponse(format, rows, params);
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
