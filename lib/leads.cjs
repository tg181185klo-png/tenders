/** Rules shared by the nightly collector and the page: which tenders are sales leads. */
const DAY = 86400000;
const TBILISI = 4 * 60 * 60 * 1000;

/** A winner is chosen but the contract is not published yet: the best time to make an offer. */
const CHOSEN = new Set([
  "გამარჯვებული გამოვლენილია",
  "მიმდინარეობს ხელშეკრულების მომზადება",
  "გამარჯვებული მიმწოდებლის მიერ გადახდილია თანხა",
]);
const SIGNED = "ხელშეკრულება დადებულია";
const NEW_DAYS = 7;
const SIGNED_DAYS = 30;
const CHOSEN_DAYS = 180;

function dayOf(value) {
  const match = String(value || "").match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  return match ? Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])) : 0;
}

function daysAgo(value, now) {
  const day = dayOf(value);
  return day ? Math.floor((now + TBILISI) / DAY) - day / DAY : Infinity;
}

/** Date the contract was published, or 0. */
function signedTime(tender) {
  return Math.max(0, ...(tender.winners || []).map((winner) => dayOf(winner.signed)));
}

function isNew(tender, now = Date.now()) {
  return daysAgo(tender.announced, now) <= NEW_DAYS;
}

function isLead(tender, now = Date.now()) {
  if (CHOSEN.has(tender.status)) return daysAgo(tender.announced, now) <= CHOSEN_DAYS;
  return (tender.winners || []).some((winner) => daysAgo(winner.signed, now) <= SIGNED_DAYS);
}

module.exports = { CHOSEN, SIGNED, dayOf, daysAgo, signedTime, isNew, isLead };
