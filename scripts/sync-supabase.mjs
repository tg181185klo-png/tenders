import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env.local");
const dataPath = path.join(root, "data", "latest.json");

function readEnv(file) {
  if (!fs.existsSync(file)) return {};
  const env = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    env[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

function dateOf(value) {
  const match = String(value || "").match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  if (!match) return null;
  return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function amountOf(value) {
  const number = Number(String(value || "").replace(/[^\d.]/g, ""));
  return Number.isFinite(number) ? number : null;
}

function haystackOf(tender) {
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
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export async function pushTenders(payload) {
  const env = { ...readEnv(envPath), ...process.env };
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.log("supabase skip: service role is not set");
    return { ok: false, reason: "no-key" };
  }
  const started = new Date().toISOString();
  const rows = (payload.tenders || []).map((tender) => ({
    id: tender.id,
    ongoing: Boolean(tender.ongoing),
    themes: tender.themes || [],
    source: tender.source || "",
    number: tender.number || "",
    buyer: tender.buyer || "",
    status: tender.status || "",
    theme: (tender.themes || []).join(", "),
    winner_name: (tender.winners || []).map((winner) => winner.name).filter(Boolean).join(", "),
    announced_on: dateOf(tender.announced),
    amount_value: amountOf(tender.amount),
    haystack: haystackOf(tender),
    payload: tender,
    synced_at: started,
  }));
  const headers = {
    apikey: key,
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
    Prefer: "resolution=merge-duplicates,return=minimal",
  };
  for (let i = 0; i < rows.length; i += 200) {
    let res;
    let text = "";
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await fetch(url + "/rest/v1/tenders?on_conflict=id", {
        method: "POST",
        headers,
        body: JSON.stringify(rows.slice(i, i + 200)),
      });
      if (res.ok) break;
      text = await res.text();
      if (res.status < 500 && res.status !== 429) break;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
    if (!res.ok) {
      console.log("supabase upsert failed", res.status, text.slice(0, 240));
      return { ok: false, reason: text.slice(0, 240) };
    }
    if (i && i % 5000 === 0) console.log("supabase", i, "/", rows.length);
  }
  const del = await fetch(url + "/rest/v1/tenders?synced_at=lt." + encodeURIComponent(started), {
    method: "DELETE",
    headers,
  });
  if (!del.ok) {
    const text = await del.text();
    console.log("supabase delete stale failed", del.status, text.slice(0, 180));
  }
  console.log("supabase upsert", rows.length);
  return { ok: true, count: rows.length };
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const payload = JSON.parse(fs.readFileSync(dataPath, "utf8"));
  pushTenders(payload)
    .then((result) => process.exit(result.ok ? 0 : 1))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
