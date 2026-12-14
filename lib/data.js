import { createClient } from "@supabase/supabase-js";
import fallback from "../data/latest.json";

export async function loadTenders() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (url && key) {
    const supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const data = [];
    let error = null;
    for (let from = 0; from < 20000; from += 1000) {
      const page = await supabase.from("tenders").select("payload,synced_at").range(from, from + 999);
      if (page.error) {
        error = page.error;
        break;
      }
      data.push(...(page.data || []));
      if (!page.data || page.data.length < 1000) break;
    }
    if (!error && data.length) {
      const tenders = data.map((row) => row.payload);
      const updated = data.reduce((latest, row) => (row.synced_at > latest ? row.synced_at : latest), "");
      return { tenders, updated, live: true };
    }
  }
  return { tenders: fallback.tenders, updated: fallback.updated, live: false };
}
