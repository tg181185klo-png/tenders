"use client";

import { useMemo, useState } from "react";

function formatUpdated(value) {
  if (!value) return "";
  if (value.includes("თბილისი")) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ka-GE", {
    timeZone: "Asia/Tbilisi",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date) + " (თბილისი)";
}

export default function Board({ tenders, updated, live }) {
  const [mode, setMode] = useState("all");
  const [theme, setTheme] = useState("");
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tenders.filter((tender) => {
      if (mode === "open" && !tender.ongoing) return false;
      if (mode === "done" && tender.ongoing) return false;
      if (theme && !(tender.themes || []).includes(theme)) return false;
      if (source && tender.source !== source) return false;
      if (!q) return true;
      const blob = [
        tender.title,
        tender.number,
        tender.buyer,
        tender.buyerCode,
        tender.status,
        tender.cpv,
        ...(tender.bids || []).flatMap((bid) => [bid.name, bid.code]),
        ...(tender.winners || []).flatMap((winner) => [winner.name, winner.code]),
      ]
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }, [tenders, mode, theme, source, query]);

  const ongoing = tenders.filter((tender) => tender.ongoing).length;

  return (
    <>
      <header>
        <h1>სტადიონი, პალეტი, პლასტმასი</h1>
        <p className="sub">
          განახლდა {formatUpdated(updated)}. {live ? "მონაცემი Supabase-დან იკითხება." : "მონაცემი ბოლო შენახული სურათია."}
        </p>
      </header>
      <section className="stats">
        <div className="stat"><b>{tenders.length}</b><span>სულ</span></div>
        <div className="stat"><b>{ongoing}</b><span>მიმდინარე</span></div>
        <div className="stat"><b>{tenders.length - ongoing}</b><span>დასრულებული</span></div>
        <div className="stat"><b>{rows.length}</b><span>ნაჩვენები</span></div>
      </section>
      <div className="tools">
        <button type="button" className={mode === "all" ? "on" : ""} onClick={() => setMode("all")}>ყველა</button>
        <button type="button" className={mode === "open" ? "on" : ""} onClick={() => setMode("open")}>მიმდინარე</button>
        <button type="button" className={mode === "done" ? "on" : ""} onClick={() => setMode("done")}>დასრულებული</button>
        <button type="button" className={theme === "სტადიონი" ? "on" : ""} onClick={() => setTheme(theme === "სტადიონი" ? "" : "სტადიონი")}>სტადიონი</button>
        <button type="button" className={theme === "პალეტი" ? "on" : ""} onClick={() => setTheme(theme === "პალეტი" ? "" : "პალეტი")}>პალეტი</button>
        <button type="button" className={theme === "პლასტმასი" ? "on" : ""} onClick={() => setTheme(theme === "პლასტმასი" ? "" : "პლასტმასი")}>პლასტმასი</button>
        <button type="button" className={source === "tenders.procurement.gov.ge" ? "on" : ""} onClick={() => setSource(source === "tenders.procurement.gov.ge" ? "" : "tenders.procurement.gov.ge")}>სახელმწიფო</button>
        <button type="button" className={source === "etenders.ge" ? "on" : ""} onClick={() => setSource(source === "etenders.ge" ? "" : "etenders.ge")}>etenders.ge</button>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ძებნა კომპანიით, კოდით, ნომრით" />
      </div>
      <div className="wrap">
        <table>
          <thead>
            <tr>
              <th>ნომერი</th>
              <th>საიტი</th>
              <th>თემა</th>
              <th>სტატუსი</th>
              <th>თარიღი</th>
              <th>შემსყიდველი</th>
              <th>თანხა</th>
              <th>მონაწილეები</th>
              <th>გამარჯვებული</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((tender) => (
              <tr key={tender.id}>
                <td>
                  <a href={tender.link} target="_blank" rel="noreferrer">{tender.number || tender.id}</a>
                  <div className="muted">{tender.kind}</div>
                </td>
                <td>{tender.source}</td>
                <td>{(tender.themes || []).join(", ")}</td>
                <td><span className={tender.ongoing ? "pill open" : "pill done"}>{tender.status || "—"}</span></td>
                <td>
                  {tender.announced || "—"}
                  <div className="muted">ვადა {tender.deadline || "—"}</div>
                </td>
                <td>
                  {tender.buyer || "—"}
                  {tender.buyerCode ? <div className="muted">{tender.buyerCode}</div> : null}
                </td>
                <td>{tender.amount || "—"}</td>
                <td className="bids">{bidsOf(tender)}</td>
                <td className="bids">{winnersOf(tender)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function bidsOf(tender) {
  if (tender.bids && tender.bids.length) {
    return tender.bids.map((bid) => (
      <div key={bid.name + bid.code}>{bid.name} ({bid.code || "კოდი არ ჩანს"}) — {bid.lastAmount || "—"}</div>
    ));
  }
  if (tender.bidsPublic) return "შეთავაზება საჯაროდ ჯერ არ ჩანს";
  return "მონაწილეები ავტორიზაციის გარეშე დახურულია" + (tender.participantsNote ? ". " + tender.participantsNote : "");
}

function winnersOf(tender) {
  if (tender.winners && tender.winners.length) {
    return tender.winners.map((winner) => (
      <div key={winner.name + winner.amount}>{winner.name} ({winner.code || "—"}) — {winner.amount}</div>
    ));
  }
  if (tender.ongoing) return "—";
  if (tender.bidsPublic) return "გამარჯვებული ხელშეკრულება საჯაროდ არ ჩანს";
  return "საჯაროდ არ ჩანს";
}
