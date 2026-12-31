"use client";

import { useEffect, useRef, useState } from "react";
import ColumnFilter from "./column-filter.js";

const COLUMNS = [
  { key: "number", label: "ნომერი" },
  { key: "source", label: "საიტი" },
  { key: "theme", label: "თემა" },
  { key: "status", label: "სტატუსი" },
  { key: "date", label: "თარიღი" },
  { key: "buyer", label: "შემსყიდველი" },
  { key: "amount", label: "თანხა" },
  { key: "participants", label: "მონაწილეები" },
  { key: "winner", label: "გამარჯვებული" },
];

// Relative widths used until the person drags a column edge; after that widths are in pixels.
const WEIGHTS = { number: 9, source: 7, theme: 34, status: 11, date: 7, buyer: 11, amount: 8, participants: 6, winner: 7 };
const COLUMN_MIN = 50;
const LAYOUT_KEY = "tenderColumns";
const DEFAULT_LAYOUT = { order: COLUMNS.map((column) => column.key), hidden: [], widths: null };

function readLayout() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(LAYOUT_KEY) || "null");
    if (!saved || !Array.isArray(saved.order)) return DEFAULT_LAYOUT;
    const known = DEFAULT_LAYOUT.order;
    const order = [...new Set(saved.order.filter((key) => known.includes(key)))];
    for (const key of known) if (!order.includes(key)) order.push(key);
    const hidden = (Array.isArray(saved.hidden) ? saved.hidden : []).filter((key) => known.includes(key));
    let widths = null;
    if (saved.widths && typeof saved.widths === "object") {
      widths = {};
      for (const key of known) {
        const value = Number(saved.widths[key]);
        if (Number.isFinite(value) && value >= COLUMN_MIN) widths[key] = value;
      }
    }
    return { order, hidden: hidden.length < known.length ? hidden : [], widths };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

function saveLayout(layout) {
  try {
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {}
}

function moveKey(order, key, target, after) {
  if (key === target) return order;
  const next = order.filter((item) => item !== key);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, key);
  return next;
}

function cell(tender, key) {
  return String(rawCell(tender, key) ?? "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

function rawCell(tender, key) {
  if (key === "number") return tender.number || tender.id;
  if (key === "source") return tender.source === "etenders.ge" ? "etenders.ge" : "სახელმწიფო";
  if (key === "theme") return tender.description || tender.title || (tender.themes || []).join(", ");
  if (key === "status") return tender.status || "";
  if (key === "date") return tender.announced || "";
  if (key === "buyer") return tender.buyer || "";
  if (key === "amount") return tender.amount || "";
  if (key === "participants") return (tender.bids || []).map((bid) => bid.name).filter(Boolean).join(", ") || tender.participantsNote || "";
  if (key === "winner") return (tender.winners || []).map((winner) => winner.name).filter(Boolean).join(", ");
  return "";
}

function decode(value) {
  return cell({ number: String(value || "") }, "number").replace(/\s+/g, " ").trim();
}

// What the tender is about, then its official category (without the numeric code) as a second line.
function topicOf(tender) {
  const category = decode(tender.cpv || tender.title).replace(/(^|,\s*)\d{8}(-\d)?\s*[-–:]?\s*/g, "$1").replace(/\s+,/g, ",");
  const text = decode(tender.description);
  const tags = (tender.themes || []).filter((theme) => theme && theme !== "სხვა");
  return { main: text || category || tags.join(", ") || "—", category: text && category !== text ? category : "", tags };
}

function Topic({ tender }) {
  const { main, category, tags } = topicOf(tender);
  return (
    <div className="topic">
      <div className="topic-main">{main}</div>
      {category || tags.length ? (
        <div className="topic-sub">
          {tags.map((tag) => (
            <span key={tag} className="tag">{tag}</span>
          ))}
          {category}
        </div>
      ) : null}
    </div>
  );
}

const TEXT_FIELDS = [
  { key: "company", label: "კომპანია (ნებისმიერ როლში)", hint: "შემსყიდველი, მონაწილე ან გამარჯვებული", suggest: "participants" },
  { key: "number", label: "ნომერი", hint: "მაგ.: NAT26 ან ნომრის ნაწილი" },
  { key: "theme", label: "თემა / აღწერა", hint: "მაგ.: სტადიონი, პალეტი" },
  { key: "buyer", label: "შემსყიდველი", hint: "სახელი ან ს/კ", suggest: "buyer" },
  { key: "participants", label: "მონაწილე", hint: "კომპანია ან ს/კ", suggest: "participants" },
  { key: "winner", label: "გამარჯვებული", hint: "კომპანია ან ს/კ", suggest: "winner" },
];

const STATUSES = [
  "გამოცხადებულია",
  "წინადადებების მიღება დაწყებულია",
  "წინადადებების მიღება დასრულებულია",
  "შერჩევა/შეფასება",
  "გამარჯვებული გამოვლენილია",
  "მიმდინარეობს ხელშეკრულების მომზადება",
  "გამარჯვებული მიმწოდებლის მიერ გადახდილია თანხა",
  "ხელშეკრულება დადებულია",
  "დასრულებული",
  "დასრულებულია უარყოფითი შედეგით",
  "არ შედგა",
  "შეწყვეტილი",
];

const EMPTY_ADV = {
  f_company: "",
  f_number: "",
  f_source: "",
  f_theme: "",
  f_status: "",
  f_buyer: "",
  f_participants: "",
  f_winner: "",
  from: "",
  to: "",
  amin: "",
  amax: "",
};

function isoDay(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

function activeCount(adv) {
  return Object.values(adv).filter((value) => String(value).trim() !== "").length;
}

function readUrl() {
  if (typeof window === "undefined") return { q: "", mode: "all", adv: EMPTY_ADV, filters: {} };
  const params = new URLSearchParams(window.location.search);
  const adv = { ...EMPTY_ADV };
  for (const key of Object.keys(EMPTY_ADV)) adv[key] = params.get(key) || "";
  const filters = {};
  for (const { key } of COLUMNS) if (params.get("c_" + key)) filters[key] = params.get("c_" + key);
  return { q: params.get("q") || "", mode: params.get("mode") || "all", adv, filters };
}

function contactLine(item) {
  return [item.phone, item.email, item.address].filter(Boolean).join(" · ");
}

export default function Board() {
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState("");
  const [mode, setMode] = useState("all");
  const [advTyped, setAdvTyped] = useState(EMPTY_ADV);
  const [adv, setAdv] = useState(EMPTY_ADV);
  const [showAdv, setShowAdv] = useState(false);
  const [ready, setReady] = useState(false);
  const [hints, setHints] = useState({});
  const [hintFor, setHintFor] = useState(null);
  const [sortKey, setSortKey] = useState("date");
  const [sortDir, setSortDir] = useState("desc");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [layout, setLayout] = useState(DEFAULT_LAYOUT);
  const [showColumns, setShowColumns] = useState(false);
  const [drop, setDrop] = useState(null);
  const [filters, setFilters] = useState({});
  const [openFilter, setOpenFilter] = useState(null);
  const headRow = useRef(null);
  const dragged = useRef(false);

  useEffect(() => {
    setLayout(readLayout());
  }, []);

  function changeLayout(change) {
    setLayout((current) => {
      const next = { ...current, ...change(current) };
      saveLayout(next);
      return next;
    });
  }

  function trackPointer(move, stop) {
    const end = (event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      document.body.classList.remove("resizing", "moving");
      stop(event);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  function startResize(event, key) {
    event.preventDefault();
    event.stopPropagation();
    const widths = { ...(layout.widths || {}) };
    for (const th of headRow.current.children) widths[th.dataset.key] = Math.round(th.getBoundingClientRect().width);
    const from = { x: event.clientX, width: widths[key] };
    document.body.classList.add("resizing");
    trackPointer(
      (e) => {
        widths[key] = Math.max(COLUMN_MIN, Math.round(from.width + e.clientX - from.x));
        setLayout((current) => ({ ...current, widths: { ...widths } }));
      },
      () => changeLayout(() => ({ widths: { ...widths } }))
    );
  }

  function startMove(event, key) {
    dragged.current = false;
    if (event.button !== 0 || event.pointerType === "touch") return;
    const startX = event.clientX;
    let target = null;
    trackPointer(
      (e) => {
        if (!dragged.current && Math.abs(e.clientX - startX) < 6) return;
        dragged.current = true;
        document.body.classList.add("moving");
        const heads = [...headRow.current.children];
        const over =
          heads.find((th) => e.clientX < th.getBoundingClientRect().right) || heads[heads.length - 1];
        const box = over.getBoundingClientRect();
        target = { key: over.dataset.key, after: e.clientX > box.left + box.width / 2, moving: key };
        setDrop(target);
      },
      (e) => {
        setDrop(null);
        if (e.type === "pointerup" && dragged.current && target) {
          changeLayout((current) => ({ order: moveKey(current.order, key, target.key, target.after) }));
        }
      }
    );
  }

  function shiftColumn(key, step) {
    changeLayout((current) => {
      const target = current.order[current.order.indexOf(key) + step];
      return target ? { order: moveKey(current.order, key, target, step > 0) } : {};
    });
  }

  function toggleColumn(key) {
    changeLayout((current) => {
      if (current.hidden.includes(key)) return { hidden: current.hidden.filter((item) => item !== key) };
      if (current.hidden.length >= current.order.length - 1) return {};
      return { hidden: [...current.hidden, key] };
    });
  }

  const ordered = layout.order.map((key) => COLUMNS.find((column) => column.key === key));
  const columns = ordered.filter((column) => !layout.hidden.includes(column.key));
  const weightSum = columns.reduce((sum, column) => sum + WEIGHTS[column.key], 0);
  const pixels = (key) => layout.widths[key] || WEIGHTS[key] * 13;
  const columnWidth = (key) => (layout.widths ? pixels(key) + "px" : (WEIGHTS[key] / weightSum) * 100 + "%");
  const tableStyle = layout.widths
    ? { width: columns.reduce((sum, column) => sum + pixels(column.key), 0), minWidth: 0 }
    : undefined;

  useEffect(() => {
    const start = readUrl();
    setTyped(start.q);
    setQuery(start.q);
    setMode(start.mode);
    setAdvTyped(start.adv);
    setAdv(start.adv);
    setFilters(start.filters);
    if (activeCount(start.adv)) setShowAdv(true);
    setReady(true);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed), 250);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    const timer = setTimeout(() => setAdv(advTyped), 350);
    return () => clearTimeout(timer);
  }, [advTyped]);

  useEffect(() => {
    setPage(1);
  }, [query, mode, adv, filters]);

  function baseParams() {
    const params = new URLSearchParams({ q: query, mode, sort: sortKey, dir: sortDir });
    for (const [key, value] of Object.entries(adv)) {
      if (String(value).trim() !== "") params.set(key, String(value).trim());
    }
    for (const [key, value] of Object.entries(filters)) params.set("c_" + key, value);
    return params;
  }

  useEffect(() => {
    if (!ready) return;
    const shown = new URLSearchParams();
    if (query) shown.set("q", query);
    if (mode !== "all") shown.set("mode", mode);
    for (const [key, value] of Object.entries(adv)) {
      if (String(value).trim() !== "") shown.set(key, String(value).trim());
    }
    for (const [key, value] of Object.entries(filters)) shown.set("c_" + key, value);
    const text = shown.toString();
    window.history.replaceState(null, "", text ? "?" + text : window.location.pathname);
  }, [ready, query, mode, adv, filters]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const params = baseParams();
    params.set("page", String(page));
    setLoading(true);
    fetch("/api/tenders?" + params.toString(), { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        setData(json);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name !== "AbortError") setLoading(false);
      });
    return () => controller.abort();
  }, [ready, query, mode, adv, filters, sortKey, sortDir, page]);

  function onSort(key) {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else {
      setSortKey(key);
      setSortDir(key === "date" || key === "amount" ? "desc" : "asc");
    }
  }

  function download(format) {
    const params = baseParams();
    params.set("format", format);
    const url = "/api/tenders?" + params.toString();
    if (format === "print") window.open(url, "_blank");
    else window.location.href = url;
  }

  function setField(key, value) {
    setAdvTyped((current) => ({ ...current, [key]: value }));
  }

  useEffect(() => {
    if (!hintFor) return;
    const field = TEXT_FIELDS.find((item) => item.key === hintFor);
    const term = (advTyped["f_" + hintFor] || "").split(/[,;]/).pop().trim();
    if (!field || !field.suggest || term.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch("/api/tenders?" + new URLSearchParams({ suggest: field.suggest, term }).toString(), { signal: controller.signal })
        .then((res) => res.json())
        .then((json) => setHints((current) => ({ ...current, [hintFor]: json.names || [] })))
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [hintFor, advTyped]);

  function setPeriod(days) {
    const today = new Date();
    if (days === "year") {
      setAdvTyped((current) => ({ ...current, from: today.getFullYear() + "-01-01", to: isoDay(today) }));
      return;
    }
    const start = new Date(today.getTime() - days * 86400000);
    setAdvTyped((current) => ({ ...current, from: isoDay(start), to: isoDay(today) }));
  }

  function setFilter(key, value) {
    setFilters((current) => {
      const next = { ...current };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
    setOpenFilter(null);
  }

  function clearAll() {
    setFilters({});
    setAdvTyped(EMPTY_ADV);
    setAdv(EMPTY_ADV);
    setTyped("");
    setQuery("");
  }

  const advCount = activeCount(adv);

  const rows = data?.rows || [];

  return (
    <div className="app">
      <header>
        <div>
          <h1>ტენდერები</h1>
          <p>
            {data ? `2025 წლის იანვრიდან. ბოლო განახლება: ${data.updated}. შემდეგი ავტომატური განახლება: ${data.nextUpdate}. სულ ${data.all}, ნაჩვენები ${data.total}, მიმდინარე ${data.ongoing}.` : "იტვირთება..."} ძებნა ეძებს შენახულ ტექსტს: სათაურს, აღწერას, შემსყიდველს, მონაწილეებს, გამარჯვებულს, კოდებს, ტელეფონს, ელფოსტას და დანარჩენ ველებს.
          </p>
        </div>
        <div className="exports">
          <button type="button" onClick={() => download("xlsx")} title="ნაჩვენები (გაფილტრული) სია Excel-ში">Excel</button>
          <button type="button" onClick={() => download("csv")} title="ნაჩვენები (გაფილტრული) სია CSV-ში">CSV</button>
          <button type="button" onClick={() => download("print")} title="ნაჩვენები (გაფილტრული) სიის ბეჭდვა">ბეჭდვა</button>
        </div>
      </header>
      <div className="tools">
        <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="ნებისმიერი სიტყვა: კომპანია, ნომერი, კატეგორია, ქალაქი, საქონელი" />
        <button type="button" className={mode === "all" ? "on" : ""} onClick={() => setMode("all")}>ყველა</button>
        <button type="button" className={mode === "open" ? "on" : ""} onClick={() => setMode("open")}>მიმდინარე</button>
        <button type="button" className={mode === "done" ? "on" : ""} onClick={() => setMode("done")}>დასრულებული</button>
        <button type="button" className={showAdv || advCount ? "adv-toggle on" : "adv-toggle"} onClick={() => setShowAdv(!showAdv)} aria-expanded={showAdv}>
          გაფართოებული ძიება{advCount ? ` (${advCount})` : ""} {showAdv ? "▴" : "▾"}
        </button>
        <button type="button" className={showColumns ? "on" : ""} onClick={() => setShowColumns(!showColumns)} aria-expanded={showColumns}>
          სვეტები {showColumns ? "▴" : "▾"}
        </button>
        {Object.keys(filters).length ? (
          <button type="button" className="clear-filters" onClick={() => setFilters({})}>ფილტრების მოხსნა ({Object.keys(filters).length}) ✕</button>
        ) : null}
        <span className="count">{loading ? "..." : data?.total}</span>
      </div>
      {showColumns ? (
        <section className="adv columns" aria-label="სვეტები">
          <div className="column-list">
            {ordered.map((column, index) => (
              <div key={column.key} className="column-item">
                <label>
                  <input type="checkbox" checked={!layout.hidden.includes(column.key)} onChange={() => toggleColumn(column.key)} />
                  {column.label}
                </label>
                <button type="button" disabled={index === 0} onClick={() => shiftColumn(column.key, -1)} aria-label={column.label + " — წინ"}>◂</button>
                <button type="button" disabled={index === ordered.length - 1} onClick={() => shiftColumn(column.key, 1)} aria-label={column.label + " — უკან"}>▸</button>
              </div>
            ))}
          </div>
          <div className="adv-foot">
            <p>სვეტის გადასაადგილებლად გადაათრიე მისი სათაური, სიგანის შესაცვლელად — სათაურის მარჯვენა კიდე. არჩევანი ამ ბრაუზერში ინახება.</p>
            <button type="button" className="clear" onClick={() => changeLayout(() => DEFAULT_LAYOUT)}>საწყისზე დაბრუნება</button>
          </div>
        </section>
      ) : null}
      {showAdv ? (
        <section className="adv" aria-label="გაფართოებული ძიება">
          <div className="adv-grid">
            {TEXT_FIELDS.map((field) => (
              <label key={field.key}>
                <span>{field.label}</span>
                <input
                  value={advTyped["f_" + field.key]}
                  onChange={(event) => setField("f_" + field.key, event.target.value)}
                  onFocus={() => setHintFor(field.key)}
                  placeholder={field.hint}
                  list={field.suggest ? "hints-" + field.key : undefined}
                  autoComplete="off"
                />
                {field.suggest ? (
                  <datalist id={"hints-" + field.key}>
                    {(hints[field.key] || []).map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                ) : null}
              </label>
            ))}
            <label>
              <span>სტატუსი</span>
              <select value={advTyped.f_status} onChange={(event) => setField("f_status", event.target.value)}>
                <option value="">ყველა სტატუსი</option>
                {STATUSES.map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </label>
            <label>
              <span>საიტი</span>
              <select value={advTyped.f_source} onChange={(event) => setField("f_source", event.target.value)}>
                <option value="">ყველა</option>
                <option value="state">სახელმწიფო (procurement.gov.ge)</option>
                <option value="etenders">etenders.ge</option>
              </select>
            </label>
            <label>
              <span>თანხა (დან — მდე)</span>
              <div className="pair">
                <input type="number" min="0" inputMode="decimal" value={advTyped.amin} onChange={(event) => setField("amin", event.target.value)} placeholder="დან" />
                <input type="number" min="0" inputMode="decimal" value={advTyped.amax} onChange={(event) => setField("amax", event.target.value)} placeholder="მდე" />
              </div>
            </label>
            <label className="wide">
              <span>გამოცხადების პერიოდი</span>
              <div className="pair">
                <input type="date" value={advTyped.from} onChange={(event) => setField("from", event.target.value)} aria-label="დან" />
                <input type="date" value={advTyped.to} onChange={(event) => setField("to", event.target.value)} aria-label="მდე" />
              </div>
              <div className="quick">
                <button type="button" onClick={() => setPeriod(7)}>7 დღე</button>
                <button type="button" onClick={() => setPeriod(30)}>30 დღე</button>
                <button type="button" onClick={() => setPeriod(90)}>3 თვე</button>
                <button type="button" onClick={() => setPeriod("year")}>ამ წელს</button>
              </div>
            </label>
          </div>
          <div className="adv-foot">
            <p>
              ველები ერთად მუშაობს. ერთ ველში <b>სივრცით</b> გამოყოფილი სიტყვები ერთად უნდა იყოს (მაგ.: <i>ქუთაისი სკოლა</i>), <b>მძიმით</b> კი რომელიმე (მაგ.: <i>პალეტი, ყუთი</i>). საკმარისია სიტყვის ნაწილიც. კომპანიის ველებში „შპს", „ი/მ" და ბრჭყალები არ არის აუცილებელი; „მონაწილე" გამარჯვებულსაც მოიცავს.
            </p>
            <button type="button" className="clear" onClick={clearAll}>გასუფთავება</button>
          </div>
        </section>
      ) : null}
      <div className="layout">
        <div className="wrap">
          <table style={tableStyle}>
            <colgroup>
              {columns.map((column) => (
                <col key={column.key} style={{ width: columnWidth(column.key) }} />
              ))}
            </colgroup>
            <thead>
              <tr ref={headRow}>
                {columns.map((column) => (
                  <th
                    key={column.key}
                    data-key={column.key}
                    className={
                      drop && drop.key === column.key && drop.moving !== column.key
                        ? drop.after ? "drop-after" : "drop-before"
                        : drop && drop.moving === column.key ? "moving" : ""
                    }
                    onPointerDown={(event) => startMove(event, column.key)}
                  >
                    <button
                      type="button"
                      className={sortKey === column.key ? "sort on" : "sort"}
                      title="დააჭირე დასალაგებლად, გადაათრიე გადასაადგილებლად"
                      onClick={() => {
                        if (dragged.current) dragged.current = false;
                        else onSort(column.key);
                      }}
                    >
                      {column.label}
                      {sortKey === column.key ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                    </button>
                    <button
                      type="button"
                      className={filters[column.key] ? "filter-button on" : "filter-button"}
                      aria-label={"ფილტრი: " + column.label}
                      title={filters[column.key] ? "ფილტრი ჩართულია" : "ფილტრი"}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        const { left, bottom } = event.currentTarget.closest("th").getBoundingClientRect();
                        setOpenFilter(openFilter?.key === column.key ? null : { key: column.key, left, bottom });
                      }}
                    >
                      <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M1 1.5h10L7.2 6.2v4.3L4.8 9V6.2z" /></svg>
                    </button>
                    <span className="col-grip" title="გადაათრიე სიგანის შესაცვლელად" onPointerDown={(event) => startResize(event, column.key)} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((tender) => (
                <tr key={tender.id} className={selected && selected.id === tender.id ? "picked" : ""} onClick={() => setSelected(tender)}>
                  {columns.map((column) => (
                    <td key={column.key} className={"c-" + column.key + (cell(tender, column.key) ? "" : " empty")} title={cell(tender, column.key)}>
                      {column.key === "number" ? (
                        <a href={tender.link} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                          {cell(tender, column.key)}
                        </a>
                      ) : column.key === "theme" ? (
                        <Topic tender={tender} />
                      ) : column.key === "status" ? (
                        <span className={tender.ongoing ? "pill open" : "pill done"}>{cell(tender, column.key) || "—"}</span>
                      ) : (
                        cell(tender, column.key) || "—"
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {data && !loading && !rows.length ? <p className="none">ამ პირობებით ტენდერი ვერ მოიძებნა.</p> : null}
          {data && data.pages > 1 ? (
            <div className="pager">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>წინა</button>
              <span>{page} / {data.pages}</span>
              <button type="button" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>შემდეგი</button>
            </div>
          ) : null}
        </div>
        {openFilter ? (
          <ColumnFilter
            key={openFilter.key}
            column={COLUMNS.find((column) => column.key === openFilter.key)}
            anchor={openFilter}
            value={filters[openFilter.key] || ""}
            params={baseParams()}
            sort={sortKey === openFilter.key ? sortDir : ""}
            onSort={(dir) => {
              setSortKey(openFilter.key);
              setSortDir(dir);
              setOpenFilter(null);
            }}
            onApply={(value) => setFilter(openFilter.key, value)}
            onClose={() => setOpenFilter(null)}
          />
        ) : null}
        {selected ? <Detail tender={selected} onClose={() => setSelected(null)} /> : null}
      </div>
    </div>
  );
}

const DETAIL_MIN = 260;
const DETAIL_DEFAULT = 340;

function readWidth() {
  try {
    const saved = Number(window.localStorage.getItem("tenderDetailWidth"));
    return Number.isFinite(saved) && saved >= DETAIL_MIN ? saved : DETAIL_DEFAULT;
  } catch {
    return DETAIL_DEFAULT;
  }
}

function saveWidth(width) {
  try {
    window.localStorage.setItem("tenderDetailWidth", String(Math.round(width)));
  } catch {}
}

function clampWidth(width) {
  const max = Math.max(DETAIL_MIN, Math.round(window.innerWidth * 0.85));
  return Math.min(max, Math.max(DETAIL_MIN, width));
}

function Detail({ tender, onClose }) {
  const [width, setWidth] = useState(DETAIL_DEFAULT);
  const drag = useRef(null);
  const topic = topicOf(tender);

  useEffect(() => {
    setWidth(clampWidth(readWidth()));
  }, []);

  function resize(next) {
    const value = clampWidth(next);
    setWidth(value);
    saveWidth(value);
  }

  function startDrag(event) {
    event.preventDefault();
    drag.current = { x: event.clientX, width };
    const move = (e) => {
      if (!drag.current) return;
      const value = clampWidth(drag.current.width + (drag.current.x - e.clientX));
      setWidth(value);
    };
    const stop = (e) => {
      if (drag.current) saveWidth(clampWidth(drag.current.width + (drag.current.x - e.clientX)));
      drag.current = null;
      document.body.classList.remove("resizing");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  }

  function printDetail() {
    document.body.classList.add("print-detail");
    const done = () => {
      document.body.classList.remove("print-detail");
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
    setTimeout(done, 1000);
  }

  return (
    <aside style={{ width }}>
      <div
        className="grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="ფანჯრის სიგანე"
        title="გადაათრიე მარცხნივ ან მარჯვნივ"
        onPointerDown={startDrag}
        onDoubleClick={() => resize(DETAIL_DEFAULT)}
      />
      <div className="detail-bar">
        <button type="button" className="close" onClick={() => resize(width + 120)} title="გაფართოება">◂ ფართო</button>
        <button type="button" className="close" onClick={() => resize(width - 120)} title="შევიწროება">ვიწრო ▸</button>
        <button type="button" className="close" onClick={printDetail}>ბეჭდვა</button>
        <button type="button" className="close" onClick={onClose}>დახურვა</button>
      </div>
      <h2 className="detail-topic">{topic.main}</h2>
      {topic.category ? <p className="detail-category">{topic.category}</p> : null}
      <p><a href={tender.link} target="_blank" rel="noreferrer">ტენდერის გვერდი</a></p>
      <dl>
        <dt>ნომერი</dt><dd>{tender.number}</dd>
        <dt>საიტი</dt><dd>{tender.source}</dd>
        <dt>სტატუსი</dt><dd>{tender.status}</dd>
        <dt>გამოცხადება</dt><dd>{tender.announced || "—"}</dd>
        <dt>ვადა</dt><dd>{tender.deadline || "—"}</dd>
        <dt>შემსყიდველი</dt><dd>{tender.buyer || "—"}</dd>
        <dt>თანხა</dt><dd>{tender.amount || "—"}</dd>
        {topic.tags.length ? <><dt>თემა</dt><dd>{topic.tags.join(", ")}</dd></> : null}
      </dl>
      {tender.description && topic.main.length > 120 ? <p className="desc">{tender.description}</p> : null}
      <h3>მონაწილეები</h3>
      {(tender.bids || []).length ? (
        <ul>
          {tender.bids.map((bid) => (
            <li key={bid.name + (bid.code || "")}>
              <b>{bid.name}</b> {bid.code ? `· ${bid.code}` : ""} · {bid.lastAmount || "—"}
              {contactLine(bid) ? <div>{contactLine(bid)}</div> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p>{tender.participantsNote || (tender.bidsPublic ? "შეთავაზება საჯაროდ ჯერ არ ჩანს." : "მონაწილეები ამ საიტზე დახურულია.")}</p>
      )}
      <h3>გამარჯვებული</h3>
      {(tender.winners || []).length ? (
        <ul>
          {tender.winners.map((winner) => (
            <li key={winner.name + (winner.amount || "")}>
              <b>{winner.name}</b> {winner.code ? `· ${winner.code}` : ""} {winner.amount ? `· ${winner.amount}` : ""}
              {contactLine(winner) ? <div>{contactLine(winner)}</div> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p>{tender.ongoing ? "ჯერ არ არის." : "საჯაროდ არ ჩანს."}</p>
      )}
    </aside>
  );
}
