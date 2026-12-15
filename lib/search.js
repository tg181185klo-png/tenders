const ENDINGS = ["ებისთვის", "ებამდე", "ებიდან", "ებში", "ებზე", "ების", "ები", "თვის", "მდე", "იდან", "ით", "ში", "ზე", "ის", "მა", "ს", "ი"];

function collect(value, out) {
  if (value == null) return;
  const kind = typeof value;
  if (kind === "string" || kind === "number" || kind === "boolean") {
    out.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out);
    return;
  }
  if (kind === "object") {
    for (const item of Object.values(value)) collect(item, out);
  }
}

export function normalize(value) {
  return String(value || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function haystackOf(tender) {
  const out = [];
  collect(tender, out);
  return normalize(out.join(" "));
}

export function forms(token) {
  const found = [token];
  for (const ending of ENDINGS) {
    if (token.endsWith(ending) && token.length - ending.length >= 4) {
      found.push(token.slice(0, -ending.length));
      break;
    }
  }
  return found;
}

export function matches(haystack, query) {
  const tokens = normalize(query).split(" ").filter(Boolean);
  if (!tokens.length) return true;
  return tokens.every((token) => forms(token).some((form) => haystack.includes(form)));
}
