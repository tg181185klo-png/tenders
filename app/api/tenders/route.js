import fs from "fs";
import path from "path";

export const dynamic = "force-dynamic";

let cache;

function load() {
  if (!cache) {
    const file = path.join(process.cwd(), "data", "latest.json");
    cache = JSON.parse(fs.readFileSync(file, "utf8"));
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

function textOf(tender) {
  return [
    tender.title,
    tender.number,
    tender.id,
    tender.source,
    tender.kind,
    tender.status,
    tender.buyer,
    tender.buyerCode,
    tender.amount,
    tender.cpv,
    tender.description,
    tender.announced,
    tender.deadline,
    tender.participantsNote,
    ...(tender.themes || []),
    ...(tender.bids || []).flatMap((bid) => [bid.name, bid.code, bid.phone, bid.email, bid.lastAmount]),
    ...(tender.winners || []).flatMap((winner) => [winner.name, winner.code, winner.phone, winner.email, winner.address, winner.amount]),
  ]
    .join(" ")
    .toLowerCase();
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

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const q = (params.get("q") || "").trim().toLowerCase();
  const mode = params.get("mode") || "all";
  const sort = params.get("sort") || "date";
  const dir = params.get("dir") === "asc" ? 1 : -1;
  const page = Math.max(1, Number(params.get("page") || 1));
  const size = 60;
  const data = load();
  let rows = data.tenders || [];
  if (mode === "open") rows = rows.filter((tender) => tender.ongoing);
  else if (mode === "done") rows = rows.filter((tender) => !tender.ongoing);
  if (q) rows = rows.filter((tender) => textOf(tender).includes(q));
  rows = rows.slice().sort((a, b) => {
    if (sort === "date") return (parseDate(a.announced) - parseDate(b.announced)) * dir;
    if (sort === "amount") return (parseAmount(a.amount) - parseAmount(b.amount)) * dir;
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
    page,
    pages: Math.max(1, Math.ceil(rows.length / size)),
    rows: rows.slice(start, start + size),
  });
}
