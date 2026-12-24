/**
 * Tender archive on disk: data/archive/meta.json plus one JSONL file per month.
 * Repeated and derivable values are left out of the files and restored by expand().
 * Until the first save, the old data/latest.json + data/subjects.json are read instead.
 */
const fs = require("fs");
const path = require("path");

const STATE = "tenders.procurement.gov.ge";
const STATE_KIND = "სახელმწიფო შესყიდვა";
const OTHER = "სხვა";
const TEXT_KEYS = ["number", "title", "status", "announced", "deadline", "bidStart", "buyer", "buyerCode", "amount", "type", "vat", "guarantee", "place", "participantsNote", "description", "leadChecked"];

const isState = (id) => String(id).startsWith("spa-");

function linkOf(id) {
  const number = String(id).replace(/^\w+-/, "");
  return isState(id) ? `https://${STATE}/public/?go=${number}&lang=ge` : `https://etenders.ge/view/${number}/`;
}

/** Drops empty, default and derivable fields. */
function compact(tender) {
  const row = { id: tender.id };
  for (const key of TEXT_KEYS) if (tender[key]) row[key] = tender[key];
  const kind = tender.kind || "";
  if (kind !== (isState(tender.id) ? STATE_KIND : "")) row.kind = kind;
  if ((tender.cpv || "") !== (isState(tender.id) ? tender.title || "" : "")) row.cpv = tender.cpv || "";
  const themes = tender.themes || [];
  if (themes.length !== 1 || themes[0] !== OTHER) row.themes = themes;
  if (tender.ongoing) row.ongoing = true;
  if (Boolean(tender.bidsPublic) !== isState(tender.id)) row.bidsPublic = Boolean(tender.bidsPublic);
  if ((tender.bids || []).length) row.bids = tender.bids;
  if ((tender.winners || []).length) row.winners = tender.winners;
  if (tender.link && tender.link !== linkOf(tender.id)) row.link = tender.link;
  if (!tender.subjectSaved) row.subjectPending = true;
  return row;
}

/** Full tender object, the shape the page and the scripts work with. */
function expand(row) {
  const state = isState(row.id);
  const tender = { source: state ? STATE : "etenders.ge", kind: row.kind ?? (state ? STATE_KIND : ""), id: row.id };
  for (const key of TEXT_KEYS) tender[key] = row[key] || "";
  tender.cpv = row.cpv ?? (state ? tender.title : "");
  tender.themes = row.themes || [OTHER];
  tender.ongoing = Boolean(row.ongoing);
  tender.bidsPublic = row.bidsPublic ?? state;
  tender.bids = row.bids || [];
  tender.winners = row.winners || [];
  tender.link = row.link || linkOf(row.id);
  // Set once the subject text was fetched, even if the source had none.
  tender.subjectSaved = !row.subjectPending;
  return tender;
}

function monthOf(tender) {
  const match = String(tender.announced || "").match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  return match ? `${match[3]}-${match[2].padStart(2, "0")}` : "undated";
}

function paths(root) {
  const data = path.join(root, "data");
  return {
    dir: path.join(data, "archive"),
    meta: path.join(data, "archive", "meta.json"),
    latest: path.join(data, "latest.json"),
    subjects: path.join(data, "subjects.json"),
  };
}

function readLegacy(files, onRow) {
  const { tenders, ...meta } = JSON.parse(fs.readFileSync(files.latest, "utf8"));
  const subjects = fs.existsSync(files.subjects) ? JSON.parse(fs.readFileSync(files.subjects, "utf8")) : {};
  for (const tender of tenders || []) {
    const text = subjects[tender.id];
    if (text !== undefined) tender.subjectSaved = true;
    if (text && text.length > (tender.description || "").length) tender.description = text;
    onRow(compact(tender));
  }
  return meta;
}

/** Calls onRow with every compact row, one month in memory at a time. Returns the metadata. */
function readRows(root, onRow) {
  const files = paths(root);
  if (!fs.existsSync(files.meta)) return readLegacy(files, onRow);
  const { count, ...meta } = JSON.parse(fs.readFileSync(files.meta, "utf8"));
  let seen = 0;
  for (const name of fs.readdirSync(files.dir).filter((item) => item.endsWith(".jsonl")).sort()) {
    for (const line of fs.readFileSync(path.join(files.dir, name), "utf8").split("\n")) {
      if (!line) continue;
      onRow(JSON.parse(line));
      seen++;
    }
  }
  if (seen !== count) throw new Error(`archive is incomplete: ${seen} of ${count} tenders`);
  return meta;
}

function loadArchive(root) {
  const tenders = [];
  const meta = readRows(root, (row) => tenders.push(expand(row)));
  return { ...meta, tenders };
}

function writeIfChanged(file, text) {
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return;
  fs.writeFileSync(file + ".tmp", text);
  fs.renameSync(file + ".tmp", file);
}

/** Writes only the months that changed, then removes the old single-file archive. */
function saveArchive(root, payload) {
  const files = paths(root);
  const { tenders, count, ...meta } = payload;
  fs.mkdirSync(files.dir, { recursive: true });
  const months = new Map();
  for (const tender of tenders) {
    const month = monthOf(tender);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(tender);
  }
  for (const [month, list] of months) {
    // A fixed order keeps the nightly git diff down to the rows that really changed.
    list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    writeIfChanged(path.join(files.dir, month + ".jsonl"), list.map((tender) => JSON.stringify(compact(tender)) + "\n").join(""));
  }
  for (const name of fs.readdirSync(files.dir)) {
    if (name.endsWith(".jsonl") && !months.has(name.slice(0, -6))) fs.unlinkSync(path.join(files.dir, name));
  }
  writeIfChanged(files.meta, JSON.stringify({ ...meta, count: tenders.length }) + "\n");
  for (const old of [files.latest, files.subjects]) if (fs.existsSync(old)) fs.unlinkSync(old);
}

module.exports = { readRows, loadArchive, saveArchive, compact, expand };
