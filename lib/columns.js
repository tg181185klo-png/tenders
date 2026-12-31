import { matches, normalize } from "./search.js";

// Excel-style column filters. In the URL a filter looks like c_<column>=<mode>~<id.id.id>~<search text>:
//   not = everything matching the search text, except the listed values
//   in  = only the listed values
// Values are sent as short ids because buyer and company names would make the address too long.

export const FILTER_KEYS = ["number", "source", "theme", "status", "date", "buyer", "amount", "participants", "winner"];
const LIST_LIMIT = 300;
const EMPTY_LABEL = "(ცარიელი)";
const COMPANY_KEYS = new Set(["buyer", "participants", "winner"]);

function decode(value) {
  return String(value ?? "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

function valuesOf(tender, key, amountNumber) {
  if (key === "number") return [decode(tender.number || tender.id)];
  if (key === "source") return [tender.source === "etenders.ge" ? "etenders.ge" : "სახელმწიფო"];
  if (key === "theme") return [decode(tender.cpv || tender.title).replace(/(^|,\s*)\d{8}(-\d)?\s*[-–:]?\s*/g, "$1").replace(/\s+,/g, ",")];
  if (key === "status") return [decode(tender.status)];
  if (key === "date") return [(String(tender.announced || "").match(/\d{1,2}[./]\d{1,2}[./]\d{4}/) || [""])[0]];
  if (key === "buyer") return [decode(tender.buyer)];
  if (key === "amount") {
    const amount = tender.amount ? amountNumber(tender.amount) : null;
    return [amount === null ? "" : amount.toFixed(2)];
  }
  const names = (key === "winner" ? tender.winners : tender.bids) || [];
  const list = [...new Set(names.map((item) => decode(item.name)).filter(Boolean))];
  if (list.length) return list;
  return [key === "participants" ? decode(tender.participantsNote) : ""];
}

function idOf(value) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const known = new Map();

function entryOf(value) {
  let entry = known.get(value);
  if (!entry) {
    entry = { id: idOf(value), value };
    known.set(value, entry);
  }
  return entry;
}

const cache = new WeakMap();

function entriesOf(tender, key, tools) {
  let saved = cache.get(tender);
  if (!saved) {
    saved = {};
    cache.set(tender, saved);
  }
  if (!saved[key]) saved[key] = valuesOf(tender, key, tools.amountNumber).map(entryOf);
  return saved[key];
}

// Tests one value against the search text. A topic is searched in its full description, not only its category.
function tester(key, term, tools) {
  const options = String(term || "").split(/[,;]/).map((part) => part.trim()).filter(Boolean);
  if (!options.length) return () => true;
  if (key === "theme") return (entry, tender) => options.some((option) => matches(tools.themeText(tender), option));
  if (key === "amount" || key === "date") {
    const plain = options.map((option) => option.replace(/[\s'`]/g, ""));
    return (entry) => plain.some((option) => entry.value.includes(option));
  }
  const results = new Map();
  const company = COMPANY_KEYS.has(key);
  const queries = company ? options.map(tools.companyQuery).filter(Boolean) : options;
  return (entry) => {
    let result = results.get(entry);
    if (result === undefined) {
      const text = company ? tools.fold(entry.value) : normalize(entry.value);
      result = queries.some((query) => matches(text, query));
      results.set(entry, result);
    }
    return result;
  };
}

export function columnFilters(params) {
  const filters = [];
  for (const key of FILTER_KEYS) {
    const match = String(params.get("c_" + key) || "").match(/^(in|not)~([a-z0-9.]*)~([\s\S]*)$/);
    if (!match) continue;
    const filter = { key, mode: match[1], ids: new Set(match[2].split(".").filter(Boolean)), term: normalize(match[3]) };
    if (filter.mode === "in" ? filter.ids.size : filter.ids.size || filter.term) filters.push(filter);
  }
  return filters;
}

export function applyColumnFilters(rows, filters, tools) {
  for (const { key, mode, ids, term } of filters) {
    const test = tester(key, mode === "not" || key === "theme" ? term : "", tools);
    rows = rows.filter((tender) =>
      entriesOf(tender, key, tools).some((entry) => ids.has(entry.id) === (mode === "in") && test(entry, tender))
    );
  }
  return rows;
}

function dateNumber(value) {
  const [day, month, year] = value.split(/[./]/).map(Number);
  return year * 10000 + month * 100 + day;
}

// Distinct values of one column with counts. Ticked values come first so that they are never cut off.
export function listValues(rows, key, term, ticked, tools) {
  const test = tester(key, normalize(term), tools);
  const counts = new Map();
  let total = 0;
  for (const tender of rows) {
    let hit = false;
    for (const entry of entriesOf(tender, key, tools)) {
      if (!test(entry, tender)) continue;
      counts.set(entry, (counts.get(entry) || 0) + 1);
      hit = true;
    }
    if (hit) total++;
  }
  const items = [...counts].map(([entry, count]) => ({ id: entry.id, value: entry.value, count }));
  items.sort((a, b) => {
    const first = ticked.has(b.id) - ticked.has(a.id);
    if (first) return first;
    if (!a.value || !b.value) return (a.value ? 0 : 1) - (b.value ? 0 : 1);
    if (key === "date") return dateNumber(b.value) - dateNumber(a.value);
    if (key === "amount") return Number(b.value) - Number(a.value);
    if (key === "number") return a.value < b.value ? 1 : -1;
    return b.count - a.count || a.value.localeCompare(b.value, "ka");
  });
  return {
    total,
    distinct: items.length,
    items: items.slice(0, LIST_LIMIT).map(({ id, value, count }) => ({
      id,
      count,
      label: !value ? EMPTY_LABEL : key === "amount" ? value.replace(/\B(?=(\d{3})+(?!\d))/g, " ").replace(/\.00$/, "") : value,
    })),
  };
}
