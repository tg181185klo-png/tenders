"use client";

import { useEffect, useRef, useState } from "react";

const OPEN = { mode: "not", ids: [], term: "" };

export function parseFilter(text) {
  const match = String(text || "").match(/^(in|not)~([a-z0-9.]*)~([\s\S]*)$/);
  return match ? { mode: match[1], ids: match[2].split(".").filter(Boolean), term: match[3] } : OPEN;
}

function writeFilter({ mode, ids, term }) {
  const text = term.trim();
  if (mode === "not" && !ids.length && !text) return "";
  return mode + "~" + ids.join(".") + "~" + text;
}

const PANEL_WIDTH = 300;

export default function ColumnFilter({ column, anchor, value, params, sort, onSort, onApply, onClose }) {
  const [draft, setDraft] = useState(() => parseFilter(value));
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState(false);
  const panel = useRef(null);
  const input = useRef(null);
  const all = useRef(null);
  const startIds = useRef(parseFilter(value).mode === "in" ? parseFilter(value).ids : []);

  useEffect(() => {
    if (window.innerWidth > 700) input.current?.focus();
    const down = (event) => {
      if (!panel.current?.contains(event.target) && !event.target.closest?.(".filter-button")) onClose();
    };
    const key = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams(params);
      query.set("values", column.key);
      query.set("term", draft.term);
      if (startIds.current.length) query.set("ticked", startIds.current.join("."));
      fetch("/api/tenders?" + query.toString(), { signal: controller.signal })
        .then((res) => {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then((json) => {
          setList(json);
          setFailed(false);
        })
        .catch((err) => {
          if (err.name !== "AbortError") setFailed(true);
        });
    }, list ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft.term]);

  const picked = new Set(draft.ids);
  const isOn = (id) => picked.has(id) === (draft.mode === "in");
  const everything = draft.mode === "not" && !draft.ids.length;
  const nothing = draft.mode === "in" && !draft.ids.length;

  useEffect(() => {
    if (all.current) all.current.indeterminate = !everything && !nothing;
  });

  function search(term) {
    // A new search starts with every result ticked, but values picked one by one are kept.
    setDraft((current) => (current.mode === "in" && current.ids.length ? { ...current, term } : { mode: "not", ids: [], term }));
  }

  function toggle(id) {
    setDraft((current) => ({
      ...current,
      ids: current.ids.includes(id) ? current.ids.filter((item) => item !== id) : [...current.ids, id],
    }));
  }

  function submit(event) {
    event.preventDefault();
    if (!nothing) onApply(writeFilter(draft));
  }

  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - PANEL_WIDTH - 8));
  const top = anchor.bottom + 4;

  return (
    <form ref={panel} className="filter-panel" role="dialog" aria-label={"ფილტრი: " + column.label} style={{ left, top, width: PANEL_WIDTH, maxHeight: `calc(100vh - ${Math.round(top) + 8}px)` }} onSubmit={submit}>
      <div className="filter-sort">
        <button type="button" className={sort === "asc" ? "on" : ""} onClick={() => onSort("asc")}>↑ ზრდადი</button>
        <button type="button" className={sort === "desc" ? "on" : ""} onClick={() => onSort("desc")}>↓ კლებადი</button>
      </div>
      <input ref={input} type="search" value={draft.term} onChange={(event) => search(event.target.value)} placeholder={"ძებნა: " + column.label} aria-label={"ძებნა: " + column.label} />
      <div className="filter-list">
        <label className="filter-all">
          <input ref={all} type="checkbox" checked={everything} onChange={() => setDraft({ ...draft, mode: everything ? "in" : "not", ids: [] })} />
          <span>{draft.term.trim() ? "ყველა ნაპოვნი" : "ყველას მონიშვნა"}</span>
          {list ? <em>{list.total}</em> : null}
        </label>
        {(list?.items || []).map((item) => (
          <label key={item.id} title={item.label}>
            <input type="checkbox" checked={isOn(item.id)} onChange={() => toggle(item.id)} />
            <span>{item.label}</span>
            <em>{item.count}</em>
          </label>
        ))}
        {failed ? <p>სია ვერ ჩაიტვირთა. სცადე თავიდან.</p> : !list ? <p>იტვირთება...</p> : !list.items.length ? <p>არაფერი მოიძებნა.</p> : null}
        {list && list.distinct > list.items.length ? <p>ნაჩვენებია {list.items.length} მნიშვნელობა {list.distinct}-დან. დანარჩენი ძებნით იპოვე.</p> : null}
      </div>
      <div className="filter-foot">
        <button type="submit" className="on" disabled={nothing}>გაფილტვრა</button>
        <button type="button" disabled={!value} onClick={() => onApply("")}>მოხსნა</button>
        <button type="button" onClick={onClose}>დახურვა</button>
      </div>
    </form>
  );
}
