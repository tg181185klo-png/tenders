import { createClient } from "@supabase/supabase-js";
import fallback from "../data/latest.json";

export async function loadTenders() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (url && key) {
    const supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.from("tenders").select("payload,synced_at").limit(2000);
    if (!error && data && data.length) {
      const tenders = data.map((row) => row.payload);
      const updated = data.reduce((latest, row) => (row.synced_at > latest ? row.synced_at : latest), "");
      return { tenders, updated, live: true };
    }
  }
  return { tenders: fallback.tenders, updated: fallback.updated, live: false };
}
