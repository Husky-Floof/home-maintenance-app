// Run: node tests/logic.test.js
var assert = require("assert");
var HM = require("../logic.js");
var n = 0;
function t(name, fn) { fn(); n++; console.log("ok  " + name); }

t("month arithmetic clamps to month end", function () {
  assert.strictEqual(HM.addMonths("2026-01-31", 1), "2026-02-28");
  assert.strictEqual(HM.addMonths("2024-01-31", 1), "2024-02-29");
  assert.strictEqual(HM.addMonths("2026-11-15", 3), "2027-02-15");
});

t("occurrences count from the anchor, so month ends don't drift", function () {
  assert.strictEqual(HM.nextOccurrence("2026-01-31", 1, "months", "2026-03-01"), "2026-03-31");
});

t("time, from schedule: done late keeps the rhythm and skips a missed slot", function () {
  var p = { kind: "time", every: 6, unit: "weeks", basis: "schedule", nextDue: "2026-01-01", anchor: "2026-01-01" };
  HM.advancePlan(p, { date: "2026-01-15" });
  assert.strictEqual(p.nextDue, "2026-02-12");
  HM.advancePlan(p, { date: "2026-02-20" });   // later than the next slot
  assert.strictEqual(p.nextDue, "2026-03-26");
});

t("time, from schedule: done early goes to the next slot", function () {
  var p = { kind: "time", every: 6, unit: "weeks", basis: "schedule", nextDue: "2026-02-12", anchor: "2026-01-01" };
  HM.advancePlan(p, { date: "2026-02-01" });
  assert.strictEqual(p.nextDue, "2026-03-26");
});

t("time, from completion", function () {
  var p = { kind: "time", every: 6, unit: "weeks", basis: "completion", nextDue: "2026-01-01" };
  HM.advancePlan(p, { date: "2026-01-15" });
  assert.strictEqual(p.nextDue, "2026-02-26");
});

t("fixed yearly dates", function () {
  var p = { kind: "dates", dates: ["10-15", "04-15"] };
  HM.initPlan(p, {}, "2026-04-15");
  assert.strictEqual(p.nextDue, "2026-04-15");
  HM.advancePlan(p, { date: "2026-04-10" });        // early
  assert.strictEqual(p.nextDue, "2026-10-15");
  HM.advancePlan(p, { date: "2027-05-01" });        // very late
  assert.strictEqual(p.nextDue, "2027-10-15");
});

var car = { id: "m1", unit: "km", readings: [
  { date: "2026-01-01", value: 50000 }, { date: "2026-04-01", value: 53000 }, { date: "2026-07-01", value: 56000 }
] };

t("meter rate is units per day", function () {
  var r = HM.rate(car);
  assert.ok(Math.abs(r - 33.15) < 0.2, String(r));
});

t("meter plan: projected date and soon/overdue", function () {
  var p = { id: "p1", kind: "meter", meterId: "m1", every: 10000, basis: "completion", nextAt: 60000 };
  var data = { meters: [car], completions: [] };
  var s = HM.planStatus(p, data, "2026-07-01", 14);
  assert.strictEqual(s.level, "ok");
  assert.ok(s.date > "2026-10-25" && s.date < "2026-11-05", s.date);
  assert.strictEqual(HM.planStatus(p, data, "2026-10-20", 14).level, "soon");
  p.nextAt = 55000;
  assert.strictEqual(HM.planStatus(p, data, "2026-07-01", 14).level, "overdue");
});

t("meter plan: from completion vs from schedule", function () {
  var a = { kind: "meter", every: 10000, basis: "completion", nextAt: 60000 };
  HM.advancePlan(a, { date: "2026-08-01", reading: 61200 });
  assert.strictEqual(a.nextAt, 71200);
  var b = { kind: "meter", every: 10000, basis: "schedule", nextAt: 60000 };
  HM.advancePlan(b, { date: "2026-08-01", reading: 61200 });
  assert.strictEqual(b.nextAt, 70000);
});

t("meter plan with a time limit: whichever comes first", function () {
  var p = { id: "p1", kind: "meter", meterId: "m1", every: 10000, basis: "completion", nextAt: 90000,
            capEvery: 12, capUnit: "months", nextDue: "2026-07-10" };
  var s = HM.planStatus(p, { meters: [car] }, "2026-07-01", 14);
  assert.strictEqual(s.level, "soon");
  assert.strictEqual(s.date, "2026-07-10");
  HM.advancePlan(p, { date: "2026-07-05", reading: 56100 });
  assert.strictEqual(p.nextDue, "2027-07-05");
});

t("condition plan: wear trending toward a limit, reset by completion", function () {
  var pads = { id: "m2", unit: "mm", readings: [
    { date: "2026-01-01", value: 10 }, { date: "2026-07-01", value: 7 }
  ] };
  var p = { id: "p2", kind: "condition", meterId: "m2", direction: "below", limit: 3, warn: 1 };
  var data = { meters: [pads], completions: [] };
  var s = HM.planStatus(p, data, "2026-07-01", 14);
  assert.strictEqual(s.level, "ok");
  assert.ok(s.date > "2027-02-20" && s.date < "2027-03-10", s.date);  // 4 mm left at 0.0166 mm/day = ~241 days
  pads.readings.push({ date: "2027-02-01", value: 3.8 });
  assert.strictEqual(HM.planStatus(p, data, "2027-02-01", 14).level, "soon");
  pads.readings.push({ date: "2027-03-01", value: 2.9 });
  assert.strictEqual(HM.planStatus(p, data, "2027-03-01", 14).level, "overdue");
  // replaced the pads: readings before the completion no longer count
  data.completions.push({ planId: "p2", date: "2027-03-05" });
  assert.strictEqual(HM.planStatus(p, data, "2027-03-05", 14).level, "unknown");
  pads.readings.push({ date: "2027-03-05", value: 11 });
  assert.strictEqual(HM.planStatus(p, data, "2027-03-05", 14).level, "ok");
});

t("condition plan: value rising above a limit", function () {
  var m = { id: "m3", readings: [{ date: "2026-01-01", value: 1.2 }, { date: "2026-03-01", value: 1.0 }] };
  var p = { id: "p3", kind: "condition", meterId: "m3", direction: "below", limit: 1.0 };
  assert.strictEqual(HM.planStatus(p, { meters: [m] }, "2026-03-01", 14).level, "overdue");
  var q = { id: "p4", kind: "condition", meterId: "m3", direction: "above", limit: 1.5 };
  assert.strictEqual(HM.planStatus(q, { meters: [m] }, "2026-03-01", 14).level, "ok");
});

t("jobs: overdue, soon, undated", function () {
  assert.strictEqual(HM.jobStatus({ due: "2026-01-01" }, "2026-01-02").level, "overdue");
  assert.strictEqual(HM.jobStatus({ due: "2026-01-10" }, "2026-01-02").level, "soon");
  assert.strictEqual(HM.jobStatus({}, "2026-01-02").level, "ok");
});

t("skip: interval goes to the next planned slot, both bases", function () {
  var a = { kind: "time", every: 6, unit: "weeks", basis: "schedule", nextDue: "2026-01-01", anchor: "2026-01-01" };
  HM.skipPlan(a, { date: "2026-01-05" });
  assert.strictEqual(a.nextDue, "2026-02-12");
  var b = { kind: "time", every: 6, unit: "weeks", basis: "completion", nextDue: "2026-01-01" };
  HM.skipPlan(b, { date: "2026-01-05" });
  assert.strictEqual(b.nextDue, "2026-02-12");      // from the planned date, not the skip date
  HM.skipPlan(b, { date: "2026-04-01" });             // skipped very late: next slot after today
  assert.strictEqual(b.nextDue, "2026-05-07");
});

t("skip: yearly dates and meter", function () {
  var d = { kind: "dates", dates: ["04-15", "10-15"], nextDue: "2026-04-15" };
  HM.skipPlan(d, { date: "2026-04-20" });
  assert.strictEqual(d.nextDue, "2026-10-15");
  var m = { kind: "meter", every: 10000, basis: "completion", nextAt: 60000, capEvery: 12, capUnit: "months", nextDue: "2026-07-01" };
  HM.skipPlan(m, { date: "2026-07-02", reading: 60500 });
  assert.strictEqual(m.nextAt, 70000);
  assert.strictEqual(m.nextDue, "2027-07-01");
});

t("skipped entries don't count as done", function () {
  var c = [{ planId: "p", date: "2026-01-01", outcome: "done" }, { planId: "p", date: "2026-02-01", outcome: "skipped" }];
  assert.strictEqual(HM.lastCompletion({ id: "p" }, c).date, "2026-01-01");
});

t("condition: postponed until a recheck date", function () {
  var m = { id: "m", readings: [{ date: "2026-01-01", value: 2.5 }] };
  var p = { id: "p", kind: "condition", meterId: "m", direction: "below", limit: 3, postponedUntil: "2026-01-20" };
  var data = { meters: [m], completions: [] };
  var s = HM.planStatus(p, data, "2026-01-02", 14);
  assert.strictEqual(s.level, "ok"); assert.strictEqual(s.date, "2026-01-20"); assert.ok(s.postponed);
  assert.strictEqual(HM.planStatus(p, data, "2026-01-10", 14).level, "soon");
  assert.strictEqual(HM.planStatus(p, data, "2026-01-20", 14).level, "overdue");
  assert.throws(function () { HM.skipPlan(p, { date: "2026-01-02" }); });
});

t("older objects: top level only if something is inside", function () {
  var list = [{ id: "house" }, { id: "kitchen", parentId: "house" }, { id: "drill", parentId: null },
    { id: "car", topLevel: false }, { id: "brakes", parentId: "car" }, { id: "garden", topLevel: true }];
  HM.initTopLevel(list);
  assert.deepStrictEqual(list.map(function (a) { return a.topLevel; }), [true, false, false, false, false, true]);
});

console.log("\n" + n + " passed");
