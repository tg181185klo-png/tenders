const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { compact, expand, loadArchive, saveArchive } = require("../lib/archive.cjs");

const state = {
  id: "spa-1", number: "NAT1", title: "45200000-მშენებლობა", cpv: "45200000-მშენებლობა", themes: ["სხვა"], status: "გამოცხადებულია",
  ongoing: true, announced: "30.11.2026 18:25", buyer: "თბილისის მერია", amount: "100 ლარი", bids: [], winners: [], bidsPublic: true,
  kind: "სახელმწიფო შესყიდვა", source: "tenders.procurement.gov.ge", link: "https://tenders.procurement.gov.ge/public/?go=1&lang=ge", description: "",
};
const other = {
  id: "et-2", number: "2", title: "პალეტი", cpv: "", themes: ["პალეტი"], status: "დასრულებული", ongoing: false, announced: "01.12.2026",
  buyer: "შპს ტესტი", amount: "", bids: [], winners: [{ name: "შპს მომგები", phone: "1" }], bidsPublic: false, kind: "გაყიდვა",
  source: "etenders.ge", link: "https://etenders.ge/view/2/", description: "ხის პალეტი",
};

function tempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tenders-"));
  fs.mkdirSync(path.join(root, "data"));
  return root;
}

test("compact and expand keep every value", () => {
  for (const tender of [state, other]) {
    const back = expand(JSON.parse(JSON.stringify(compact(tender))));
    for (const key of Object.keys(tender)) assert.deepStrictEqual(back[key], tender[key], key);
  }
});

test("the old single file is converted, with subject texts, and then removed", () => {
  const root = tempRoot();
  const latest = path.join(root, "data", "latest.json");
  fs.writeFileSync(latest, JSON.stringify({ updated: "x", tenders: [state, other] }));
  fs.writeFileSync(path.join(root, "data", "subjects.json"), JSON.stringify({ "spa-1": "სკოლის რემონტი" }));
  saveArchive(root, loadArchive(root));
  assert.ok(!fs.existsSync(latest));
  assert.deepStrictEqual(fs.readdirSync(path.join(root, "data", "archive")).sort(), ["2026-11.jsonl", "2026-12.jsonl", "meta.json"]);
  const back = loadArchive(root);
  assert.strictEqual(back.updated, "x");
  assert.strictEqual(back.tenders[0].description, "სკოლის რემონტი");
  assert.strictEqual(back.tenders[0].subjectSaved, true);
  assert.strictEqual(back.tenders[1].subjectSaved, false);
});

test("a damaged archive is refused instead of silently losing tenders", () => {
  const root = tempRoot();
  saveArchive(root, { updated: "x", tenders: [state, other] });
  fs.unlinkSync(path.join(root, "data", "archive", "2026-11.jsonl"));
  assert.throws(() => loadArchive(root), /incomplete/);
});
