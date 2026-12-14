"use client";

import { useMemo, useState } from "react";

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

function formatUpdated(value) {
  if (!value) return "";
  if (String(value).includes("თბილისი")) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return (
    new Intl.DateTimeFormat("ka-GE", {
      timeZone: "Asia/Tbilisi",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date) + " (თბილისი)"
  );
}

function parseDate(value) {
  const match = String(value || "").match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  if (!match) return 0;
  return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
}

function parseAmount(value) {
  const digits = String(value || "").replace(/[^\d.,]/g, "").replace(/,/g, "");
  const number = Number(digits);
  return Number.isFinite(number) ? number : 0;
}

function people(list) {
  return (list || []).map((item) => item.name).filter(Boolean).join(", ");
}

function contactLine(item) {
  return [item.phone, item.email, item.address].filter(Boolean).join(" · ");
}

function haystack(tender) {
  const bits = [
    tender.title,
    tender.number,
    tender.id,
    tender.source,
    tender.kind,
    tender.status,
    tender.buyer,
    tender.buyerCode,
    tender.buyerPhone,
    tender.buyerEmail,
    tender.amount,
    tender.cpv,
    tender.description,
    tender.announced,
    tender.deadline,
    ...(tender.themes || []),
    ...(tender.bids || []).flatMap((bid) => [bid.name, bid.code, bid.phone, bid.email, bid.lastAmount]),
    ...(tender.winners || []).flatMap((winner) => [winner.name, winner.code, winner.phone, winner.email, winner.address, winner.amount]),
  ];
  return bits.join(" ").toLowerCase();
}

function cell(tender, key) {
  if (key === "number") return tender.number || tender.id;
  if (key === "source") return tender.source === "etenders.ge" ? "etenders.ge" : "სახელმწიფო";
  if (key === "theme") return (tender.themes || []).join(", ");
  if (key === "status") return tender.status || "";
  if (key === "date") return tender.announced || "";
  if (key === "buyer") return tender.buyer || "";
  if (key === "amount") return tender.amount || "";
  if (key === "participants") return people(tender.bids) || tender.participantsNote || "";
  if (key === "winner") return people(tender.winners);
  return "";
}

function compare(a, b, key) {
  if (key === "date") return parseDate(a.announced) - parseDate(b.announced);
  if (key === "amount") return parseAmount(a.amount) - parseAmount(b.amount);
  return cell(a, key).localeCompare(cell(b, key), "ka");
}

function csvEscape(value) {
  const text = String(value ?? "").replace(/"/g, '""');
  return `"${text}"`;
}

export default function Board({ tenders, updated, live }) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("all");
  const [sortKey, setSortKey] = useState("date");
  const [sortDir, setSortDir] = useState("desc");
  const [selected, setSelected] = useState(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = tenders.filter((tender) => {
      if (mode === "open" && !tender.ongoing) return false;
      if (mode === "done" && tender.ongoing) return false;
      if (!q) return true;
      return haystack(tender).includes(q);
    });
    filtered.sort((a, b) => {
      const result = compare(a, b, sortKey);
      return sortDir === "asc" ? result : -result;
    });
    return filtered;
  }, [tenders, query, mode, sortKey, sortDir]);

  function onSort(key) {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else {
      setSortKey(key);
      setSortDir(key === "date" || key === "amount" ? "desc" : "asc");
    }
  }

  function download() {
    const header = ["ნომერი", "საიტი", "თემა", "სტატუსი", "გამოცხადება", "ვადა", "შემსყიდველი", "შემსყიდველის კოდი", "თანხა", "მონაწილეები", "გამარჯვებული", "გამარჯვებულის კოდი", "ტელეფონი", "ელფოსტა", "მისამართი", "ბმული", "აღწერა"];
    const lines = [header.map(csvEscape).join(",")];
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
          tender.buyerCode,
          tender.amount,
          (tender.bids || []).map((bid) => `${bid.name} ${bid.code || ""} ${bid.lastAmount || ""}`.trim()).join(" | "),
          (tender.winners || []).map((item) => item.name).join(" | "),
          winner.code || "",
          winner.phone || tender.buyerPhone || "",
          winner.email || tender.buyerEmail || "",
          winner.address || "",
          tender.link,
          tender.description || tender.title,
        ]
          .map(csvEscape)
          .join(",")
      );
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "tenderebi.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  const ongoing = tenders.filter((tender) => tender.ongoing).length;

  return (
    <div className="app">
      <header>
        <div>
          <h1>ტენდერები</h1>
          <p>განახლდა {formatUpdated(updated)}. სულ {tenders.length}, მიმდინარე {ongoing}. {live ? "ბაზა Supabase." : "ბაზა ჯერ ადგილობრივი სურათია, Supabase-ის ცხრილის შემდეგ იქაც ჩაიწერება."}</p>
        </div>
        <button type="button" onClick={download}>ჩამოტვირთვა CSV</button>
      </header>
      <div className="tools">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ძებნა ყველაფერში: ნომერი, კომპანია, კოდი, ტელეფონი, ელფოსტა, აღწერა" />
        <button type="button" className={mode === "all" ? "on" : ""} onClick={() => setMode("all")}>ყველა</button>
        <button type="button" className={mode === "open" ? "on" : ""} onClick={() => setMode("open")}>მიმდინარე</button>
        <button type="button" className={mode === "done" ? "on" : ""} onClick={() => setMode("done")}>დასრულებული</button>
        <span className="count">{rows.length}</span>
      </div>
      <div className="layout">
        <div className="wrap">
          <table>
            <colgroup>
              {COLUMNS.map((column) => (
                <col key={column.key} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <th key={column.key}>
                    <button type="button" className={sortKey === column.key ? "sort on" : "sort"} onClick={() => onSort(column.key)}>
                      {column.label}
                      {sortKey === column.key ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((tender) => (
                <tr key={tender.id} className={selected && selected.id === tender.id ? "picked" : ""} onClick={() => setSelected(tender)}>
                  {COLUMNS.map((column) => (
                    <td key={column.key} title={cell(tender, column.key)}>
                      {column.key === "number" ? (
                        <a href={tender.link} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                          {cell(tender, column.key)}
                        </a>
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
        </div>
        {selected ? <Detail tender={selected} onClose={() => setSelected(null)} /> : null}
      </div>
    </div>
  );
}

function Detail({ tender, onClose }) {
  return (
    <aside>
      <button type="button" className="close" onClick={onClose}>დახურვა</button>
      <h2>{tender.title || tender.number}</h2>
      <p><a href={tender.link} target="_blank" rel="noreferrer">ტენდერის გვერდი</a></p>
      <dl>
        <dt>ნომერი</dt><dd>{tender.number}</dd>
        <dt>საიტი</dt><dd>{tender.source}</dd>
        <dt>სტატუსი</dt><dd>{tender.status}</dd>
        <dt>გამოცხადება</dt><dd>{tender.announced || "—"}</dd>
        <dt>ვადა</dt><dd>{tender.deadline || "—"}</dd>
        <dt>შემსყიდველი</dt><dd>{tender.buyer || "—"} {tender.buyerCode ? `(${tender.buyerCode})` : ""}</dd>
        <dt>თანხა</dt><dd>{tender.amount || "—"}</dd>
        <dt>თემა</dt><dd>{(tender.themes || []).join(", ")}</dd>
      </dl>
      {tender.description ? <p className="desc">{tender.description}</p> : null}
      <h3>მონაწილეები</h3>
      {(tender.bids || []).length ? (
        <ul>
          {tender.bids.map((bid) => (
            <li key={bid.name + bid.code}>
              <b>{bid.name}</b> {bid.code ? `· ${bid.code}` : ""} · {bid.lastAmount || "—"}
              {contactLine(bid) ? <div>{contactLine(bid)}</div> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p>{tender.bidsPublic ? "შეთავაზება საჯაროდ ჯერ არ ჩანს." : "მონაწილეები ამ საიტზე ავტორიზაციის გარეშე დახურულია."} {tender.participantsNote}</p>
      )}
      <h3>გამარჯვებული</h3>
      {(tender.winners || []).length ? (
        <ul>
          {tender.winners.map((winner) => (
            <li key={winner.name + winner.amount}>
              <b>{winner.name}</b> {winner.code ? `· ${winner.code}` : ""} · {winner.amount}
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
