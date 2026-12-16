/**
 * Morning merge: every tender whose registration date is in the last 3 days.
 * Keeps the full archive already stored in data/latest.json.
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const LATEST = path.join(ROOT, "data", "latest.json");

function tbilisiParts() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tbilisi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type).value;
  return { day: Number(get("day")), month: Number(get("month")), year: Number(get("year")) };
}

function format(date) {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}.${month}.${date.getFullYear()}`;
}

function stamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tbilisi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("day")}.${get("month")}.${get("year")} ${get("hour")}:${get("minute")} (თბილისი)`;
}

async function main() {
  const now = tbilisiParts();
  const tillDate = new Date(now.year, now.month - 1, now.day);
  const fromDate = new Date(tillDate);
  fromDate.setDate(fromDate.getDate() - 3);
  process.env.DAILY_FROM = format(fromDate);
  process.env.DAILY_TILL = format(tillDate);
  process.env.DAILY_STAMP = stamp();
  const before = fs.existsSync(LATEST) ? JSON.parse(fs.readFileSync(LATEST, "utf8")).tenders.length : 0;
  if (process.env.SKIP_IF_UPDATED_TODAY === "1" && before) {
    const existing = JSON.parse(fs.readFileSync(LATEST, "utf8"));
    const today = process.env.DAILY_STAMP.slice(0, 10);
    if (String(existing.updated || "").startsWith(today)) {
      console.log("already updated today", existing.updated);
      return;
    }
  }
  const result = spawnSync(process.execPath, [path.join(__dirname, "backfill-2024.js"), "--daily"], {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  if (result.status) process.exit(result.status);
  const payload = JSON.parse(fs.readFileSync(LATEST, "utf8"));
  if (payload.tenders.length < before) {
    console.error("refusing to shrink the archive", before, "->", payload.tenders.length);
    process.exit(1);
  }
  payload.updated = stamp();
  if (!payload.till || payload.till === "15.12.2026") payload.till = process.env.DAILY_TILL;
  fs.writeFileSync(LATEST, JSON.stringify(payload));
  console.log("daily added", payload.tenders.length - before, "total", payload.tenders.length, "updated", payload.updated);
}

if (process.argv[1] && process.argv[1].endsWith("daily.js")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
