const test = require("node:test");
const assert = require("node:assert");
const { parseBids, parseContracts, parseProfile } = require("../scripts/leads.js");
const { isLead, isNew, signedTime } = require("../lib/leads.cjs");

// Trimmed copies of the real page markup, December 2026.
const BIDS = `<tr bgcolor="#ffffff" id="B718638815529"> <td class="activebid1"> <a href="#" onclick="ShowProfile(6796)"><img></a> <span class="color-1">ნოვა</span> </td> <td class="activebid1"><strong>28\`240.00</strong>&nbsp;<br /><span class="date">14.12.2026 09:54</span></td> <td class="activebid1">29\`000.00&nbsp;<br /><span class="date">14.12.2026 09:50</span></td> <td align="center" class="activebid1">[1]</td> </tr>
<tr bgcolor="#ffffff" id="B718638815667"> <td class="activebid1"> <a href="#" onclick="ShowProfile(1228)"><img></a> <span class="color-1">ჯი არ სი</span> </td> <td class="activebid1"><strong>27\`471.00</strong>&nbsp;<br /><span class="date">14.12.2026 11:45</span></td> <td class="activebid1">27\`471.00&nbsp;</td> </tr>`;
const DOCS = `<!-- <div><p>ხელშეკრულება</p> <table> <tr> <td><a href="#" onclick="ShowProfile(1228)"><img></a> <strong>ჯი არ სი</strong><br/> ნომერი/თანხა: N03/5718.12.2026 / 27471 ლარი<br/> ხელშეკრულება ძალაშია: 18.12.2026 - 31.01.2027<br/> <span class="date">18.12.2026 14:13</span></td></tr></table></div> -->`;
const PROFILE = `<tr> <td>საიდენტიფიკაციო კოდი</td> <td>205017578</td> </tr><tr> <td>მისამართი</td> <td>ეველინა თავაძის 38 ბ</td> </tr> <tr> <td>ტელეფონი</td> <td>+995 32 2209900</td> </tr><a href="mailto:info@example.ge">x</a>`;

test("bidders and prices are read", () => {
  const bids = parseBids(BIDS);
  assert.strictEqual(bids.length, 2);
  assert.deepStrictEqual(bids[0], { orgId: "6796", name: "ნოვა", lastAmount: "28240.00", firstAmount: "29000.00", time: "14.12.2026 09:54" });
});

test("a contract number with slashes does not break the amount", () => {
  assert.deepStrictEqual(parseContracts(DOCS), [{ orgId: "1228", name: "ჯი არ სი", amount: "27471 ლარი", period: "18.12.2026 - 31.01.2027", signed: "18.12.2026" }]);
  assert.deepStrictEqual(parseContracts("<!-- -->"), []);
});

test("company contacts are read, personal ID numbers are not", () => {
  assert.deepStrictEqual(parseProfile(PROFILE), { code: "205017578", phone: "+995 32 2209900", email: "info@example.ge", address: "ეველინა თავაძის 38 ბ" });
  assert.strictEqual(parseProfile(PROFILE.replace("205017578", "01001000000")).code, "");
});

test("new and lead periods", () => {
  const now = Date.UTC(2026, 11, 24, 6);
  assert.ok(isNew({ announced: "17.12.2026 10:00" }, now));
  assert.ok(!isNew({ announced: "16.12.2026 10:00" }, now));
  assert.ok(isLead({ status: "გამარჯვებული გამოვლენილია", announced: "01.12.2026" }, now));
  assert.ok(isLead({ status: "ხელშეკრულება დადებულია", winners: [{ name: "a", signed: "24.11.2026" }] }, now));
  assert.ok(!isLead({ status: "ხელშეკრულება დადებულია", winners: [{ name: "a", signed: "20.11.2026" }] }, now));
  assert.ok(!isLead({ status: "გამოცხადებულია", announced: "23.12.2026" }, now));
  assert.strictEqual(signedTime({}), 0);
});
