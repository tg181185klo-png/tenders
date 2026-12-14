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

export async function pushTenders(payload) {
  const env = { ...readEnv(envPath), ...process.env };
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.log("supabase skip: .env.local has no service role");
    return { ok: false, reason: "no-key" };
  }
  const started = new Date().toISOString();
  const rows = (payload.tenders || []).map((tender) => ({
    id: tender.id,
    ongoing: Boolean(tender.ongoing),
    themes: tender.themes || [],
    source: tender.source,
    payload: tender,
    synced_at: started,
  }));
  const headers = {
    apikey: key,
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
    Prefer: "resolution=merge-duplicates,return=minimal",
  };
  for (let i = 0; i < rows.length; i += 100) {
    const res = await fetch(url + "/rest/v1/tenders?on_conflict=id", {
      method: "POST",
      headers,
      body: JSON.stringify(rows.slice(i, i + 100)),
    });
    if (!res.ok) {
      const text = await res.text();
      console.log("supabase upsert failed", res.status, text.slice(0, 240));
      return { ok: false, reason: text.slice(0, 240) };
    }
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
