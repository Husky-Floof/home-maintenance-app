/* Home Maintenance: scheduling rules. No DOM here, so it runs in the browser
   (window.HM) and in Node for tests (require("./logic.js")).

   Dates are local calendar days as "YYYY-MM-DD" strings, and all date
   arithmetic is done in UTC so daylight saving never shifts a day.

   Plan kinds:
     time       every N days/weeks/months/years
     dates      on fixed dates each year (e.g. 15 Apr and 15 Oct)
     meter      every N units of a meter (km, hours, cycles), optionally
                "or every N months, whichever comes first"
     condition  when a measured value crosses a limit (e.g. pad wear < 3 mm)
   Basis (time and meter): "schedule" repeats from the planned date/value,
   "completion" repeats from when (or at what reading) it was actually done. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HM = api;
})(this, function () {
  "use strict";
  var DAY = 864e5;

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function parse(d) { var p = String(d).split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function fmt(ms) { var x = new Date(ms); return x.getUTCFullYear() + "-" + pad(x.getUTCMonth() + 1) + "-" + pad(x.getUTCDate()); }
  function today(now) { var n = now || new Date(); return n.getFullYear() + "-" + pad(n.getMonth() + 1) + "-" + pad(n.getDate()); }
  function addDays(d, n) { return fmt(parse(d) + n * DAY); }
  function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / DAY); }
  function monthLen(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  function addMonths(d, n) {
    var p = d.split("-"), y = +p[0], m = +p[1] - 1 + n, day = +p[2];
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + "-" + pad(m + 1) + "-" + pad(Math.min(day, monthLen(y, m)));
  }
  function addInterval(d, every, unit) {
    every = Number(every) || 0;
    if (unit === "days") return addDays(d, every);
    if (unit === "weeks") return addDays(d, every * 7);
    if (unit === "months") return addMonths(d, every);
    if (unit === "years") return addMonths(d, every * 12);
    throw new Error("Unknown unit " + unit);
  }
  function maxDate(a, b) { return !a ? b : !b ? a : (a > b ? a : b); }

  // First date anchor + k*interval (k >= 0) that is strictly after `after`.
  // Counting from the anchor, not chaining, so 31 Jan monthly stays on month ends.
  function nextOccurrence(anchor, every, unit, after) {
    if (!(every > 0)) return null;
    var k = 0, d = anchor;
    if (d <= after) {
      var approx = { days: 1, weeks: 7, months: 30.44, years: 365.25 }[unit];
      k = Math.max(0, Math.floor(daysBetween(anchor, after) / (approx * every)) - 1);
      d = addInterval(anchor, k * every, unit);
    }
    while (d <= after) { k++; d = addInterval(anchor, k * every, unit); }
    return d;
  }

  // dates: ["04-15", "10-15"]. First one strictly after `after`.
  function nextYearlyDate(dates, after) {
    var list = (dates || []).slice().sort();
    if (!list.length) return null;
    var y = +after.slice(0, 4);
    for (var yy = y; yy <= y + 2; yy++) {
      for (var i = 0; i < list.length; i++) {
        var p = list[i].split("-"), m = +p[0] - 1;
        var d = yy + "-" + pad(m + 1) + "-" + pad(Math.min(+p[1], monthLen(yy, m)));
        if (d > after) return d;
      }
    }
    return null;
  }

  // ---------- meters ----------
  function sortedReadings(meter, since) {
    return ((meter && meter.readings) || [])
      .filter(function (r) {
        if (!since) return true;
        if (typeof since === "string") return r.date >= since;
        return r.date > since.date || (r.date === since.date && (r.t || 0) >= (since.t || 0));
      })
      .slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.t || 0) - (b.t || 0); });
  }
  function latest(meter, since) { var r = sortedReadings(meter, since); return r[r.length - 1] || null; }

  // Units per day, a least-squares fit over the last year of readings.
  function rate(meter, since) {
    var all = sortedReadings(meter, since);
    if (all.length < 2) return null;
    var last = all[all.length - 1].date;
    var use = all.filter(function (r) { return daysBetween(r.date, last) <= 365; });
    if (use.length < 2) use = all.slice(-2);
    var x0 = parse(use[0].date), n = use.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
    use.forEach(function (r) {
      var x = (parse(r.date) - x0) / DAY, y = Number(r.value);
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    });
    var den = n * sxx - sx * sx;
    if (den === 0) return null; // all on the same day
    return (n * sxy - sx * sy) / den;
  }

  // ---------- status ----------
  var LEVEL = { overdue: 0, soon: 1, ok: 2, unknown: 3, paused: 4 };

  function dateLevel(due, t, soonDays) {
    var d = daysBetween(t, due);
    return d < 0 ? "overdue" : d <= soonDays ? "soon" : "ok";
  }
  function worse(a, b) {
    if (!a) return b; if (!b) return a;
    if (LEVEL[a.level] !== LEVEL[b.level]) return LEVEL[a.level] < LEVEL[b.level] ? a : b;
    return (a.date || "9999") <= (b.date || "9999") ? a : b;
  }

  function lastCompletion(plan, completions) {
    // Only real completions count: skipped and postponed entries are history, not work done.
    var list = (completions || []).filter(function (c) { return c.planId === plan.id && (c.outcome || "done") === "done"; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.t || 0) - (b.t || 0); });
    return list[list.length - 1] || null;
  }

  /* Returns { level, date, projected, remaining, reading, rate, reason }
     level: overdue | soon | ok | unknown | paused
     date: the due date, or the projected date for meter/condition plans. */
  function planStatus(plan, data, t, soonDays) {
    t = t || today(); soonDays = soonDays == null ? 14 : soonDays;
    if (plan.paused) return { level: "paused", date: null, reason: "Paused" };
    var meter = plan.meterId ? (data.meters || []).filter(function (m) { return m.id === plan.meterId; })[0] : null;

    if (plan.kind === "time" || plan.kind === "dates") {
      if (!plan.nextDue) return { level: "unknown", date: null, reason: "No due date" };
      return { level: dateLevel(plan.nextDue, t, soonDays), date: plan.nextDue, projected: false };
    }

    if (plan.kind === "meter") {
      var cap = plan.capEvery && plan.nextDue
        ? { level: dateLevel(plan.nextDue, t, soonDays), date: plan.nextDue, projected: false, reason: "time limit" } : null;
      var cur = latest(meter);
      if (!meter || !cur) return worse(cap, { level: "unknown", date: null, reason: "No reading yet" });
      var remaining = Number(plan.nextAt) - Number(cur.value);
      var r = rate(meter);
      var st = { level: "ok", date: null, projected: true, remaining: remaining, reading: cur, rate: r };
      if (remaining <= 0) { st.level = "overdue"; st.date = cur.date; st.projected = false; }
      else {
        if (r > 0) st.date = addDays(cur.date, Math.ceil(remaining / r));
        var close = remaining <= 0.1 * Number(plan.every);
        if (close || (st.date && daysBetween(t, st.date) <= soonDays)) st.level = "soon";
        if (st.date && st.date < t) st.reason = "Probably reached. Log a reading";
      }
      return worse(cap, st);
    }

    if (plan.kind === "condition") {
      // Postponed: not due again until the recheck date (a new reading lifts it, see the app).
      if (plan.postponedUntil && plan.postponedUntil > t) {
        return { level: dateLevel(plan.postponedUntil, t, soonDays), date: plan.postponedUntil, projected: false, postponed: true };
      }
      var done = lastCompletion(plan, data.completions);
      var since = done ? { date: done.date, t: done.t } : null;  // readings logged after the work
      var c = latest(meter, since);
      if (!meter || !c) return { level: "unknown", date: null, reason: done ? "No reading since last done" : "No reading yet" };
      var v = Number(c.value), limit = Number(plan.limit), warn = Number(plan.warn) || 0;
      var below = plan.direction !== "above";
      var gap = below ? v - limit : limit - v;   // > 0 while still fine
      var rr = rate(meter, since);
      var s = { level: "ok", date: null, projected: true, remaining: gap, reading: c, rate: rr };
      if (gap <= 0) { s.level = "overdue"; s.date = c.date; s.projected = false; return s; }
      var toward = below ? -rr : rr;            // units per day toward the limit
      if (toward > 0) s.date = addDays(c.date, Math.ceil(gap / toward));
      if (gap <= warn || (s.date && daysBetween(t, s.date) <= soonDays)) s.level = "soon";
      if (s.date && s.date < t) s.reason = "Probably past the limit. Log a reading";
      return s;
    }
    return { level: "unknown", date: null, reason: "Unknown plan type" };
  }

  function jobStatus(job, t, soonDays) {
    t = t || today(); soonDays = soonDays == null ? 14 : soonDays;
    if (job.done) return { level: "done", date: job.doneAt };
    if (!job.due) return { level: "ok", date: null };
    return { level: dateLevel(job.due, t, soonDays), date: job.due };
  }

  // ---------- setting the first due date / value ----------
  // Fills plan.nextDue / plan.nextAt / plan.anchor from the form's start values.
  function initPlan(plan, data, t) {
    t = t || today();
    if (plan.kind === "time") {
      plan.nextDue = plan.nextDue || addInterval(t, plan.every, plan.unit);
      plan.anchor = plan.nextDue;
    } else if (plan.kind === "dates") {
      plan.nextDue = nextYearlyDate(plan.dates, addDays(t, -1));
    } else if (plan.kind === "meter") {
      if (plan.nextAt == null || plan.nextAt === "") {
        var meter = (data.meters || []).filter(function (m) { return m.id === plan.meterId; })[0];
        var cur = latest(meter);
        plan.nextAt = (cur ? Number(cur.value) : 0) + Number(plan.every);
      }
      plan.nextDue = plan.capEvery ? (plan.nextDue || addInterval(t, plan.capEvery, plan.capUnit)) : null;
    }
    return plan;
  }

  /* Moves the plan to its next due date/value after a completion.
     done: { date, reading } (reading: the meter value when it was done). */
  function advancePlan(plan, done) {
    var d = done.date;
    if (plan.kind === "time") {
      if (plan.basis === "completion") {
        plan.anchor = d;
        plan.nextDue = addInterval(d, plan.every, plan.unit);
      } else {
        plan.anchor = plan.anchor || plan.nextDue || d;
        plan.nextDue = nextOccurrence(plan.anchor, Number(plan.every), plan.unit, maxDate(plan.nextDue, d));
      }
    } else if (plan.kind === "dates") {
      plan.nextDue = nextYearlyDate(plan.dates, maxDate(plan.nextDue, d));
    } else if (plan.kind === "meter") {
      var every = Number(plan.every), at = done.reading;
      if (at != null && at !== "") {
        at = Number(at);
        if (plan.basis === "completion") plan.nextAt = at + every;
        else { var n = Number(plan.nextAt) || at; while (n <= at) n += every; plan.nextAt = n; }
      } else if (plan.basis !== "completion") {
        plan.nextAt = Number(plan.nextAt) + every;
      }
      if (plan.capEvery) plan.nextDue = addInterval(d, plan.capEvery, plan.capUnit);
    }
    // condition plans have no stored next: status reads the readings since the last completion
    return plan;
  }

  /* Closes the current cycle as not done: the next planned slot becomes due.
     Schedule-based kinds only (time, dates, meter). Condition plans are postponed instead.
     at: { date, reading } (reading: the meter's current value, for meter plans). */
  function skipPlan(plan, at) {
    var d = at.date;
    if (plan.kind === "time") {
      // the next slot counted from the planned date, whichever basis the plan uses
      var from = plan.nextDue || d;
      plan.anchor = plan.basis === "completion" ? from : (plan.anchor || from);
      plan.nextDue = nextOccurrence(plan.anchor, Number(plan.every), plan.unit, maxDate(from, d));
    } else if (plan.kind === "dates") {
      plan.nextDue = nextYearlyDate(plan.dates, maxDate(plan.nextDue, d));
    } else if (plan.kind === "meter") {
      var every = Number(plan.every), n = Number(plan.nextAt), cur = at.reading;
      n += every;
      if (cur != null && cur !== "") while (n <= Number(cur)) n += every;
      plan.nextAt = n;
      if (plan.capEvery && plan.nextDue) {
        plan.nextDue = nextOccurrence(plan.nextDue, Number(plan.capEvery), plan.capUnit, maxDate(plan.nextDue, d));
      }
    } else {
      throw new Error("Condition plans are postponed, not skipped");
    }
    return plan;
  }

  // Objects saved before the top-level tick box existed: one without a parent
  // counts as top level if it has something inside it. Runs once per object.
  function initTopLevel(assets) {
    var hasKids = {};
    assets.forEach(function (a) { if (a.parentId) hasKids[a.parentId] = true; });
    assets.forEach(function (a) { if (a.topLevel == null) a.topLevel = !a.parentId && !!hasKids[a.id]; });
    return assets;
  }

  return {
    skipPlan: skipPlan, initTopLevel: initTopLevel,
    today: today, addDays: addDays, addMonths: addMonths, addInterval: addInterval, daysBetween: daysBetween,
    nextOccurrence: nextOccurrence, nextYearlyDate: nextYearlyDate,
    sortedReadings: sortedReadings, latest: latest, rate: rate,
    planStatus: planStatus, jobStatus: jobStatus, lastCompletion: lastCompletion,
    initPlan: initPlan, advancePlan: advancePlan, LEVEL: LEVEL
  };
});
