"use client";

import { useEffect, useState } from "react";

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

function cell(tender, key) {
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

function contactLine(item) {
  return [item.phone, item.email, item.address].filter(Boolean).join(" · ");
}

export default function Board() {
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState("");
  const [mode, setMode] = useState("all");
  const [sortKey, setSortKey] = useState("date");
  const [sortDir, setSortDir] = useState("desc");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed), 250);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    setPage(1);
  }, [query, mode]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query, mode, sort: sortKey, dir: sortDir, page: String(page) });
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
  }, [query, mode, sortKey, sortDir, page]);

  function onSort(key) {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else {
      setSortKey(key);
      setSortDir(key === "date" || key === "amount" ? "desc" : "asc");
    }
  }

  function download() {
    const params = new URLSearchParams({ q: query, mode, sort: sortKey, dir: sortDir, format: "csv" });
    window.location.href = "/api/tenders?" + params.toString();
  }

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
        <button type="button" onClick={download}>ჩამოტვირთვა CSV</button>
      </header>
      <div className="tools">
        <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="ნებისმიერი სიტყვა: კომპანია, ნომერი, კატეგორია, ქალაქი, საქონელი" />
        <button type="button" className={mode === "all" ? "on" : ""} onClick={() => setMode("all")}>ყველა</button>
        <button type="button" className={mode === "open" ? "on" : ""} onClick={() => setMode("open")}>მიმდინარე</button>
        <button type="button" className={mode === "done" ? "on" : ""} onClick={() => setMode("done")}>დასრულებული</button>
        <span className="count">{loading ? "..." : data?.total}</span>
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
          {data && data.pages > 1 ? (
            <div className="pager">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>წინა</button>
              <span>{page} / {data.pages}</span>
              <button type="button" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>შემდეგი</button>
            </div>
          ) : null}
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
        <dt>შემსყიდველი</dt><dd>{tender.buyer || "—"}</dd>
        <dt>თანხა</dt><dd>{tender.amount || "—"}</dd>
        <dt>თემა</dt><dd>{(tender.themes || []).join(", ")}</dd>
      </dl>
      {tender.description ? <p className="desc">{tender.description}</p> : null}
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
