/* Home Maintenance: a small CMMS for the home.
   Plain JavaScript, no build step, same approach as Field Photo.
   Scheduling rules live in logic.js (window.HM) and are tested in tests/.
   All data is saved on this phone in localStorage under "hm:data";
   More › Back up exports it as a JSON file. */
(function () {
  "use strict";

  var APP_VERSION = "1"; // keep in step with SHELL_VERSION in sw.js
  var KEY = "hm:data";
  var view = document.getElementById("view");
  var HM = window.HM;

  // ---------- data ----------
  function blank() {
    return { schema: 1, assets: [], meters: [], plans: [], jobs: [], completions: [],
             settings: { theme: "auto", soonDays: 14, lastBackup: null } };
  }
  function normalise(d) {
    var b = blank();
    if (!d || typeof d !== "object") return b;
    Object.keys(b).forEach(function (k) { if (d[k] == null) d[k] = b[k]; });
    d.settings = Object.assign(b.settings, d.settings || {});
    return d;
  }
  function load() {
    try { var raw = localStorage.getItem(KEY); if (raw) return normalise(JSON.parse(raw)); } catch (e) { /* fall through */ }
    return blank();
  }
  var db = load();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch (e) { toast("Couldn't save on this phone: " + e.message); }
    askPersist();
  }
  // Ask the browser not to clear our data when space runs low.
  var persistAsked = false;
  function askPersist() {
    if (persistAsked || !navigator.storage || !navigator.storage.persist) return;
    persistAsked = true;
    navigator.storage.persist().catch(function () {});
  }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function stamp(o) { var now = new Date().toISOString(); if (!o.createdAt) o.createdAt = now; o.updatedAt = now; return o; }
  function byId(list, id) { return id ? db[list].filter(function (x) { return x.id === id; })[0] || null : null; }
  function remove(list, id) { db[list] = db[list].filter(function (x) { return x.id !== id; }); }
  function today() { return HM.today(); }
  function soonDays() { return Number(db.settings.soonDays) || 14; }

  // ---------- DOM helpers ----------
  function el(tag, attrs) {
    var node = document.createElement(tag), value;
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === "text") node.textContent = v;
        else if (k === "class") node.className = v;
        else if (k === "value") value = v;
        else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? "" : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    if (value != null) node.value = value; // after children, so a <select> has its options
    return node;
  }
  function add(node, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { add(node, c); }); return; }
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  function toast(msg) {
    var t = document.getElementById("toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 2800);
  }
  function mount() {
    view.textContent = "";
    for (var i = 0; i < arguments.length; i++) add(view, arguments[i]);
    window.scrollTo(0, 0);
  }

  // ---------- formatting ----------
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmtDate(d, withYear) {
    if (!d) return "";
    var p = d.slice(0, 10).split("-");
    var s = (+p[2]) + " " + MONTHS[+p[1] - 1];
    if (withYear || p[0] !== today().slice(0, 4)) s += " " + p[0];
    return s;
  }
  function fmtMD(md) { var p = md.split("-"); return (+p[1]) + " " + MONTHS[+p[0] - 1]; }
  var NUM = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  function num(n) { return n == null || n === "" || isNaN(n) ? "" : NUM.format(Number(n)); }
  function withUnit(n, unit) { return num(n) + (unit ? " " + unit : ""); }
  function rel(d) {
    var n = HM.daysBetween(today(), d);
    if (n < -1) return (-n) + " days overdue";
    if (n === -1) return "1 day overdue";
    if (n === 0) return "Today";
    if (n === 1) return "Tomorrow";
    if (n <= 13) return "In " + n + " days";
    if (n <= 60) return "In " + Math.round(n / 7) + " weeks";
    return fmtDate(d);
  }
  var UNIT_ONE = { days: "day", weeks: "week", months: "month", years: "year" };
  function every(n, unit) { return "every " + (Number(n) === 1 ? UNIT_ONE[unit] : n + " " + unit); }

  // ---------- lookups ----------
  function meterOf(plan) { return byId("meters", plan.meterId); }
  function assetName(id) { var a = byId("assets", id); return a ? a.name : ""; }
  function planStatus(p) { return HM.planStatus(p, db, today(), soonDays()); }
  function jobStatus(j) { return HM.jobStatus(j, today(), soonDays()); }
  function completionsOf(planId) {
    return db.completions.filter(function (c) { return c.planId === planId; })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.t || 0) - (a.t || 0); });
  }

  function triggerText(p) {
    var m = meterOf(p), unit = m ? m.unit : "";
    if (p.kind === "time") return cap(every(p.every, p.unit)) + (p.basis === "completion" ? " after last done" : "");
    if (p.kind === "dates") return "Every year on " + (p.dates || []).slice().sort().map(fmtMD).join(", ");
    if (p.kind === "meter") {
      return "Every " + withUnit(p.every, unit) + (m ? " (" + m.name + ")" : "") +
        (p.capEvery ? " or " + every(p.capEvery, p.capUnit) : "");
    }
    if (p.kind === "condition") {
      return "When " + (m ? m.name : "reading") + (p.direction === "above" ? " > " : " < ") + withUnit(p.limit, unit);
    }
    return "";
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // Pill text for a plan or job status.
  function statusText(st, plan) {
    var m = plan ? meterOf(plan) : null, unit = m ? m.unit : "";
    if (st.level === "paused") return "Paused";
    if (st.level === "done") return "Done " + fmtDate(st.date);
    if (st.level === "unknown") return st.reason || "No date";
    if (st.reason && st.date && st.date < today()) return "Check now";
    if (st.level === "overdue") {
      if (st.projected === false && st.remaining != null) return "Due now";
      return st.date ? rel(st.date) : "Due now";
    }
    if (st.date) return (st.projected ? "~ " : "") + rel(st.date);
    if (st.remaining != null) return withUnit(st.remaining, unit) + " to go";
    return "No date";
  }
  function pill(st, plan) { return el("span", { class: "pill " + st.level, text: statusText(st, plan) }); }

  // ---------- header, back ----------
  // In-app history, so Back returns to where you came from (and leaves forms
  // you saved out of the way), but never exits the app.
  function curHash() { return location.hash || "#/"; }
  var stack = [curHash()], replacing = false;
  function header(title, back) {
    return el("div", { class: "bar" },
      back ? el("a", { class: "back", href: back, text: "‹ Back", onclick: function (e) { e.preventDefault(); goBack(back); } })
        : el("h1", { text: title }));
  }
  function go(hash, replace) {
    if (hash === curHash()) { route(); return; }
    replacing = !!replace;
    if (replace) location.replace(hash); else location.hash = hash;
  }
  function goBack(fallback) { if (stack.length > 1) history.back(); else go(fallback || "#/", true); }

  // ---------- sheets ----------
  function sheet(title, build) {
    var shade = el("div", { class: "shade", onclick: close });
    var box = el("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": title }, el("h2", { text: title }));
    function close() {
      box.remove(); shade.remove();
      window.removeEventListener("hashchange", close); document.removeEventListener("keydown", esc);
    }
    function esc(e) { if (e.key === "Escape") close(); }
    build(box, close);
    document.body.appendChild(shade); document.body.appendChild(box);
    window.addEventListener("hashchange", close); document.addEventListener("keydown", esc);
    return close;
  }
  function field(label, input, hint) {
    return el("label", { class: "f" }, label, input, hint ? el("div", { class: "hint", text: hint }) : null);
  }

  // Corrective / follow-up job fields, shared by both completion sheets.
  function followUpFields(defaultDue) {
    var title = el("input", { type: "text", placeholder: "What needs fixing?", maxlength: 120 });
    var due = el("input", { type: "date", value: defaultDue || "" });
    var high = el("input", { type: "checkbox" });
    var box = el("div", { class: "box", hidden: true },
      field("Corrective job", title),
      field("Complete by (optional)", due),
      el("label", { class: "check" }, high, "High priority"));
    var toggle = el("input", { type: "checkbox", onchange: function () { box.hidden = !toggle.checked; if (toggle.checked) title.focus(); } });
    return {
      nodes: [el("label", { class: "check" }, toggle, "Create a corrective job from what I found"), box],
      wanted: function () { return toggle.checked; },
      read: function () { return { title: title.value.trim(), due: due.value || null, priority: high.checked ? "high" : "normal" }; },
      focusTitle: function () { title.focus(); }
    };
  }

  function completePlanSheet(plan, after) {
    var m = meterOf(plan);
    sheet("Done: " + plan.title, function (box, close) {
      var date = el("input", { type: "date", value: today(), required: true });
      var cur = m ? HM.latest(m) : null;
      var reading = m ? el("input", { type: "number", inputmode: "decimal", step: "any",
        placeholder: cur ? "Last: " + num(cur.value) : "" }) : null;
      var notes = el("textarea", { rows: 3, placeholder: "What you did and what you noticed: wear, leaks, parts used…" });
      var fu = followUpFields();
      var readingLabel = plan.kind === "condition"
        ? "New " + (m ? m.name : "reading") + " after the work (" + (m ? m.unit : "") + ")"
        : m ? m.name + " now (" + m.unit + ")" : "";
      var readingHint = plan.kind === "condition"
        ? "For example the new pad thickness. The plan restarts from this reading."
        : plan.basis === "completion" ? "The next one is due " + withUnit(plan.every, m && m.unit) + " after this reading." : null;
      add(box, el("div", { class: "form" },
        field("Done on", date),
        m ? field(readingLabel, reading, readingHint) : null,
        field("Observations", notes),
        fu.nodes,
        el("div", { class: "actions" },
          el("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: close }),
          el("button", { type: "button", class: "btn", text: "Save", onclick: function () {
            if (!date.value) { toast("Pick the date it was done"); return; }
            var r = reading && reading.value !== "" ? Number(reading.value) : null;
            if (plan.kind === "meter" && r == null && plan.basis === "completion" && cur) r = Number(cur.value);
            if (r != null && m && m.kind !== "measure" && cur && r < Number(cur.value) &&
                !confirm("That is lower than the last reading (" + withUnit(cur.value, m.unit) + "). Save anyway?")) return;
            var f = fu.wanted() ? fu.read() : null;
            if (f && !f.title) { toast("Say what the corrective job is"); fu.focusTitle(); return; }
            var c = { id: uid(), planId: plan.id, date: date.value, notes: notes.value.trim(), reading: r, t: Date.now() };
            if (r != null && m && reading.value !== "") {
              m.readings.push({ id: uid(), date: date.value, value: r, t: c.t, note: "When done: " + plan.title });
            }
            HM.advancePlan(plan, { date: date.value, reading: r });
            stamp(plan);
            if (f) {
              var j = stamp({ id: uid(), title: f.title, notes: c.notes, due: f.due, priority: f.priority, assetId: plan.assetId,
                done: false, fromPlanId: plan.id, fromCompletionId: c.id });
              db.jobs.push(j);
              c.correctiveJobId = j.id;
            }
            db.completions.push(stamp(c));
            save(); close();
            var st = planStatus(plan);
            toast(f ? "Saved, with a corrective job" : st.date ? "Saved. Next: " + fmtDate(st.date) : "Saved");
            (after || route)();
          } }))));
    });
  }

  function completeJobSheet(job, after) {
    sheet("Done: " + job.title, function (box, close) {
      var date = el("input", { type: "date", value: today() });
      var notes = el("textarea", { rows: 3, placeholder: "What was done, parts, cost…" });
      var fu = followUpFields();
      add(box, el("div", { class: "form" },
        field("Done on", date),
        field("Notes", notes),
        fu.nodes,
        el("div", { class: "actions" },
          el("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: close }),
          el("button", { type: "button", class: "btn", text: "Save", onclick: function () {
            var f = fu.wanted() ? fu.read() : null;
            if (f && !f.title) { toast("Say what the follow-up job is"); fu.focusTitle(); return; }
            job.done = true; job.doneAt = date.value || today(); job.doneNotes = notes.value.trim();
            stamp(job);
            if (f) {
              var j = stamp({ id: uid(), title: f.title, notes: job.doneNotes, due: f.due, priority: f.priority,
                assetId: job.assetId, done: false, fromJobId: job.id, fromPlanId: job.fromPlanId || null });
              db.jobs.push(j); job.followUpJobId = j.id;
            }
            save(); close();
            toast(f ? "Done, with a follow-up job" : "Done");
            (after || route)();
          } }))));
    });
  }

  function readingSheet(meter, after) {
    var meters = meter ? [meter] : db.meters;
    if (!meters.length) { go("#/new/meter"); return; }
    sheet("Log a reading", function (box, close) {
      var pick = el("select", {}, meters.map(function (m) {
        return el("option", { value: m.id, text: m.name + (m.assetId ? " · " + assetName(m.assetId) : "") + " (" + m.unit + ")" });
      }));
      var date = el("input", { type: "date", value: today() });
      var value = el("input", { type: "number", inputmode: "decimal", step: "any" });
      var hint = el("div", { class: "hint" });
      function upd() {
        var m = byId("meters", pick.value), c = HM.latest(m);
        hint.textContent = c ? "Last: " + withUnit(c.value, m.unit) + " on " + fmtDate(c.date) : "First reading";
      }
      pick.addEventListener("change", upd); upd();
      add(box, el("div", { class: "form" },
        meters.length > 1 ? field("Meter", pick) : null,
        el("div", { class: "inline" }, field("Reading", value), field("Date", date)),
        hint,
        el("div", { class: "actions" },
          el("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: close }),
          el("button", { type: "button", class: "btn", text: "Save", onclick: function () {
            var m = byId("meters", pick.value), c = HM.latest(m);
            if (value.value === "" || isNaN(Number(value.value))) { toast("Enter the reading"); value.focus(); return; }
            var v = Number(value.value);
            if (m.kind !== "measure" && c && v < Number(c.value) && date.value >= c.date &&
                !confirm("That is lower than the last reading (" + withUnit(c.value, m.unit) + "). Save anyway?")) return;
            m.readings.push({ id: uid(), date: date.value || today(), value: v, t: Date.now() });
            stamp(m); save(); close();
            var due = db.plans.filter(function (p) { return p.meterId === m.id && /overdue|soon/.test(planStatus(p).level); });
            toast(due.length ? "Saved. " + due.length + " plan" + (due.length > 1 ? "s" : "") + " now due" : "Saved");
            (after || route)();
          } }))));
    });
  }

  function addMenu(items) {
    sheet("Add", function (box, close) {
      add(box, el("div", { class: "menu" }, items.map(function (it) {
        return el("button", { type: "button", onclick: function () { close(); it[2](); } }, el("b", { text: it[0] }), el("span", { text: it[1] }));
      })));
    });
  }
  var ADD = {
    job: ["Job", "A one-off task, with or without a date", function () { go("#/new/job"); }],
    plan: ["Planned activity", "Repeats by time, dates, meter or condition", function () { go("#/new/plan"); }],
    reading: ["Meter reading", "km, hours, wear measurement…", function () { readingSheet(null); }],
    asset: ["Asset", "Car, boiler, house, garden…", function () { go("#/new/asset"); }],
    meter: ["Meter", "Something you measure: odometer, pad thickness…", function () { go("#/new/meter"); }]
  };
  var fab = el("button", { type: "button", class: "fab", text: "+ Add", hidden: true });
  document.body.appendChild(fab);
  function setFab(fn) { fab.hidden = !fn; fab.onclick = fn || null; }

  // ---------- rows ----------
  function planRow(p, showAsset) {
    var st = planStatus(p);
    var sub = [showAsset !== false ? assetName(p.assetId) : null, triggerText(p)].filter(Boolean).join(" · ");
    return el("div", { class: "row" },
      el("a", { href: "#/plan/" + p.id }, el("b", { text: p.title }), el("span", { class: "muted", text: sub })),
      pill(st, p),
      p.paused ? null : el("button", { type: "button", class: "donebtn", text: "✓", "aria-label": "Mark " + p.title + " done",
        onclick: function () { completePlanSheet(p); } }));
  }
  function jobRow(j, showAsset) {
    var st = jobStatus(j);
    var src = j.fromPlanId ? "Corrective" : j.fromJobId ? "Follow-up" : null;
    var sub = [showAsset !== false ? assetName(j.assetId) : null, src, j.priority === "high" ? "High priority" : null]
      .filter(Boolean).join(" · ");
    return el("div", { class: "row" },
      el("a", { href: "#/job/" + j.id }, el("b", { text: (j.priority === "high" && !j.done ? "! " : "") + j.title }),
        sub ? el("span", { class: "muted", text: sub }) : null),
      j.done || j.due ? pill(st) : null,
      j.done ? null : el("button", { type: "button", class: "donebtn", text: "✓", "aria-label": "Mark " + j.title + " done",
        onclick: function () { completeJobSheet(j); } }));
  }
  function section(label, rows, count) {
    if (!rows.length) return null;
    return [el("div", { class: "lab" }, label, count != null ? el("span", { class: "count", text: String(count) }) : null),
            el("div", { class: "list" }, rows)];
  }
  function empty(title, text, actions) {
    return el("div", { class: "card empty" }, el("b", { text: title }), text, actions ? el("div", { class: "actions" }, actions) : null);
  }
  function sortByStatus(a, b) {
    var la = HM.LEVEL[a.st.level] == null ? 2 : HM.LEVEL[a.st.level], lb = HM.LEVEL[b.st.level] == null ? 2 : HM.LEVEL[b.st.level];
    if (la !== lb) return la - lb;
    var pa = a.item.priority === "high" ? 0 : 1, pb = b.item.priority === "high" ? 0 : 1;
    var da = a.st.date || "9999", dbb = b.st.date || "9999";
    return da < dbb ? -1 : da > dbb ? 1 : pa - pb;
  }

  // ---------- Today ----------
  function agenda() {
    var out = [];
    db.plans.forEach(function (p) { if (!p.paused) out.push({ type: "plan", item: p, st: planStatus(p) }); });
    db.jobs.forEach(function (j) { if (!j.done) out.push({ type: "job", item: j, st: jobStatus(j) }); });
    return out.sort(sortByStatus);
  }
  function rowFor(a) { return a.type === "plan" ? planRow(a.item) : jobRow(a.item); }

  function renderToday() {
    setFab(function () { addMenu([ADD.job, ADD.plan, ADD.reading]); });
    if (!db.plans.length && !db.jobs.length) {
      mount(header("Home"), welcome());
      return;
    }
    var all = agenda();
    var over = all.filter(function (a) { return a.st.level === "overdue"; });
    var soon = all.filter(function (a) { return a.st.level === "soon"; });
    var horizon = HM.addDays(today(), 60);
    var next = all.filter(function (a) { return a.st.level === "ok" && a.st.date && a.st.date <= horizon; });
    var undated = all.filter(function (a) { return a.type === "job" && a.st.level === "ok" && !a.st.date; });
    var unknown = all.filter(function (a) { return a.st.level === "unknown"; });
    var openJobs = db.jobs.filter(function (j) { return !j.done; }).length;
    mount(
      header("Home"),
      el("div", { class: "summary" },
        el("a", { href: "#/", class: "is-overdue", onclick: scrollTo("sec-over") }, el("b", { text: String(over.length) }), el("span", { text: "Overdue" })),
        el("a", { href: "#/", class: "is-soon", onclick: scrollTo("sec-soon") }, el("b", { text: String(soon.length) }), el("span", { text: "Due soon" })),
        el("a", { href: "#/jobs" }, el("b", { text: String(openJobs) }), el("span", { text: "Open jobs" }))),
      !over.length && !soon.length ? el("div", { class: "card", style: "margin-top:12px" },
        el("b", { text: "All caught up." }), " Nothing is due in the next " + soonDays() + " days.") : null,
      el("div", { id: "sec-over" }, section("Overdue", over.map(rowFor), over.length)),
      el("div", { id: "sec-soon" }, section("Due in the next " + soonDays() + " days", soon.map(rowFor), soon.length)),
      section("Needs a reading", unknown.map(rowFor)),
      section("Next 2 months", next.map(rowFor)),
      section("Jobs without a date", undated.map(rowFor)));
  }
  function scrollTo(id) {
    return function (e) { e.preventDefault(); var n = document.getElementById(id); if (n && n.firstChild) n.scrollIntoView({ behavior: "smooth" }); };
  }
  function welcome() {
    return el("div", {},
      el("p", { text: "Keep track of one-off jobs, planned maintenance and meter readings for your house, car and garden. Everything stays on this phone." }),
      el("div", { class: "menu" },
        el("button", { type: "button", onclick: function () { go("#/new/job"); } }, el("b", { text: "Add a job" }), el("span", { text: "Something to fix or do once, like a dripping tap" })),
        el("button", { type: "button", onclick: function () { go("#/new/plan"); } }, el("b", { text: "Add planned maintenance" }), el("span", { text: "Repeats every few weeks, on set dates, by km or by wear" })),
        el("button", { type: "button", onclick: loadExample }, el("b", { text: "Try it with example data" }), el("span", { text: "A house, a car and a garden. Erase it later under More" }))),
      el("p", { class: "muted", text: "Tip: install it from your browser menu (Add to Home Screen) so it opens like an app and keeps your data safe." }));
  }

  // ---------- Jobs ----------
  function renderJobs(tab) {
    tab = tab === "done" ? "done" : "open";
    setFab(function () { go("#/new/job"); });
    var list = db.jobs.filter(function (j) { return tab === "done" ? j.done : !j.done; });
    var rows;
    if (tab === "open") rows = list.map(function (j) { return { item: j, st: jobStatus(j) }; }).sort(sortByStatus).map(function (a) { return jobRow(a.item); });
    else rows = list.sort(function (a, b) { return (b.doneAt || "") < (a.doneAt || "") ? -1 : 1; }).map(function (j) { return jobRow(j); });
    mount(header("Jobs"),
      el("div", { class: "seg", role: "tablist" },
        el("button", { type: "button", class: tab === "open" ? "on" : "", text: "Open (" + db.jobs.filter(function (j) { return !j.done; }).length + ")", onclick: function () { go("#/jobs", true); } }),
        el("button", { type: "button", class: tab === "done" ? "on" : "", text: "Done", onclick: function () { go("#/jobs/done", true); } })),
      rows.length ? el("div", { class: "list", style: "margin-top:6px" }, rows)
        : el("div", { style: "margin-top:12px" }, tab === "open"
          ? empty("No open jobs", "Add one-off jobs here. Corrective jobs you raise when completing planned maintenance appear here too.",
              el("a", { class: "btn", href: "#/new/job", text: "Add a job" }))
          : empty("Nothing done yet", "Completed jobs are kept here.")));
  }

  // ---------- Planned ----------
  function renderPlans() {
    setFab(function () { go("#/new/plan"); });
    if (!db.plans.length) {
      mount(header("Planned"), empty("No planned maintenance yet",
        "Set up activities that repeat: every 6 weeks, every spring and autumn, every 10,000 km, or when wear reaches a limit.",
        el("a", { class: "btn", href: "#/new/plan", text: "Add planned activity" })));
      return;
    }
    var groups = {};
    db.plans.forEach(function (p) { (groups[p.assetId || ""] = groups[p.assetId || ""] || []).push({ item: p, st: planStatus(p) }); });
    var keys = Object.keys(groups).sort(function (a, b) {
      if (!a) return 1; if (!b) return -1; return assetName(a).localeCompare(assetName(b));
    });
    mount(header("Planned"), keys.map(function (k) {
      return section(k ? assetName(k) : "No asset", groups[k].sort(sortByStatus).map(function (a) { return planRow(a.item, false); }), groups[k].length);
    }));
  }

  function renderPlan(id) {
    var p = byId("plans", id);
    if (!p) return notFound();
    setFab(null);
    var st = planStatus(p), m = meterOf(p), hist = completionsOf(p.id), last = hist[0];
    // Condition plans restart at each completion (new pads), so only later readings count.
    var since = p.kind === "condition" && last ? { date: last.date, t: last.t } : null;
    var cur = m ? HM.latest(m, since) || HM.latest(m) : null, r = m ? HM.rate(m, since) : null;
    var facts = [];
    function fact(k, v) { if (v) facts.push(el("div", {}, k, el("b", { text: v }))); }
    if (p.kind === "time" || p.kind === "dates") fact("Next due", fmtDate(p.nextDue, true));
    if (p.kind === "meter") {
      fact("Due at", withUnit(p.nextAt, m && m.unit));
      if (st.remaining != null) fact(st.remaining > 0 ? "To go" : "Over by", withUnit(Math.abs(st.remaining), m.unit));
      if (p.capEvery) fact("Or by date", fmtDate(p.nextDue, true));
    }
    if (p.kind === "condition") {
      fact("Limit", (p.direction === "above" ? "Above " : "Below ") + withUnit(p.limit, m && m.unit));
      if (st.remaining != null) fact(st.remaining > 0 ? "Margin left" : "Past limit by", withUnit(Math.abs(st.remaining), m.unit));
    }
    if (st.projected && st.date) fact("Projected", "~ " + fmtDate(st.date, true));
    if (cur) fact("Latest reading", withUnit(cur.value, m.unit) + " · " + fmtDate(cur.date));
    if (r != null && m) fact("Usage", rateText(r, m.unit));
    fact("Last done", last ? fmtDate(last.date, true) : "Never");
    if (p.kind === "time" || p.kind === "meter") fact("Repeats from", p.basis === "completion" ? "Last completion" : "Planned " + (p.kind === "meter" ? "reading" : "date"));
    mount(
      header("", "#/plans"),
      el("div", { class: "muted", text: assetName(p.assetId) }),
      el("h2", { text: p.title }),
      el("p", {}, pill(st, p), " ", el("span", { class: "muted", text: triggerText(p) })),
      st.reason && st.level !== "unknown" ? el("p", { class: "muted", text: st.reason }) : null,
      el("div", { class: "card facts" }, facts),
      p.notes ? [el("div", { class: "lab", text: "Instructions" }), el("div", { class: "notes", text: p.notes })] : null,
      el("div", { class: "actions" },
        p.paused ? null : el("button", { type: "button", class: "btn", text: "✓ Mark done", onclick: function () { completePlanSheet(p); } }),
        m ? el("button", { type: "button", class: "btn ghost", text: "Log reading", onclick: function () { readingSheet(m); } }) : null,
        el("a", { class: "btn ghost", href: "#/edit/plan/" + p.id, text: "Edit" })),
      el("div", { class: "lab" }, "History", el("span", { class: "count", text: String(hist.length) })),
      hist.length ? hist.map(function (c) {
        var cj = byId("jobs", c.correctiveJobId);
        return el("div", { class: "hist" },
          el("b", { text: fmtDate(c.date, true) }),
          c.reading != null && m ? el("span", { class: "muted", text: "Reading: " + withUnit(c.reading, m.unit) }) : null,
          c.notes ? el("div", { class: "notes", text: c.notes }) : null,
          cj ? el("a", { class: "link-corr", href: "#/job/" + cj.id, text: "→ Corrective: " + cj.title + (cj.done ? " (done)" : "") }) : null,
          el("button", { type: "button", class: "btn small ghost", style: "margin-top:6px", text: "Remove",
            onclick: function () {
              if (!confirm("Remove this entry from the history? The next due date isn't changed; edit the plan to adjust it.")) return;
              remove("completions", c.id); save(); route();
            } }));
      }) : el("p", { class: "muted", text: "Not done yet. When you mark it done, the date, reading and your observations are kept here." }));
  }
  function rateText(r, unit) {
    if (Math.abs(r) * 30.44 >= 1 || r === 0) return withUnit(Math.round(r * 30.44 * 10) / 10, unit) + " / month";
    return withUnit(Math.round(r * 365.25 * 100) / 100, unit) + " / year";
  }

  // ---------- Job detail ----------
  function renderJob(id) {
    var j = byId("jobs", id);
    if (!j) return notFound();
    setFab(null);
    var st = jobStatus(j), plan = byId("plans", j.fromPlanId), comp = byId("completions", j.fromCompletionId);
    var parent = byId("jobs", j.fromJobId), child = byId("jobs", j.followUpJobId);
    var facts = [];
    function fact(k, v) { if (v) facts.push(el("div", {}, k, el("b", { text: v }))); }
    fact("Complete by", j.due ? fmtDate(j.due, true) : "No date");
    fact("Asset", assetName(j.assetId));
    fact("Priority", j.priority === "high" ? "High" : "Normal");
    fact("Added", fmtDate((j.createdAt || "").slice(0, 10), true));
    if (j.done) fact("Done", fmtDate(j.doneAt, true));
    mount(
      header("", "#/jobs"),
      el("h2", { text: j.title }),
      el("p", {}, pill(st)),
      plan ? el("p", { class: "card" }, "Corrective job from ", el("a", { href: "#/plan/" + plan.id, text: plan.title }),
        comp ? " (done " + fmtDate(comp.date, true) + ")" : "") : null,
      parent ? el("p", { class: "card" }, "Follow-up of ", el("a", { href: "#/job/" + parent.id, text: parent.title })) : null,
      el("div", { class: "card facts" }, facts),
      j.notes ? [el("div", { class: "lab", text: plan ? "Observations" : "Notes" }), el("div", { class: "notes", text: j.notes })] : null,
      j.done && j.doneNotes ? [el("div", { class: "lab", text: "Done notes" }), el("div", { class: "notes", text: j.doneNotes })] : null,
      child ? el("p", {}, "→ Follow-up: ", el("a", { href: "#/job/" + child.id, text: child.title })) : null,
      el("div", { class: "actions" },
        j.done
          ? el("button", { type: "button", class: "btn ghost", text: "Reopen", onclick: function () { j.done = false; j.doneAt = null; stamp(j); save(); route(); } })
          : el("button", { type: "button", class: "btn", text: "✓ Mark done", onclick: function () { completeJobSheet(j); } }),
        el("a", { class: "btn ghost", href: "#/edit/job/" + j.id, text: "Edit" })));
  }

  // ---------- Assets & meters ----------
  function renderAssets() {
    setFab(function () { addMenu([ADD.asset, ADD.meter, ADD.reading]); });
    var rows = db.assets.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (a) {
      var plans = db.plans.filter(function (p) { return p.assetId === a.id; });
      var jobs = db.jobs.filter(function (j) { return j.assetId === a.id && !j.done; });
      var due = plans.filter(function (p) { return /overdue|soon/.test(planStatus(p).level); }).length +
        jobs.filter(function (j) { return /overdue|soon/.test(jobStatus(j).level); }).length;
      return el("div", { class: "row" },
        el("a", { href: "#/asset/" + a.id }, el("b", { text: a.name }),
          el("span", { class: "muted", text: plans.length + " planned · " + jobs.length + " open jobs" })),
        due ? el("span", { class: "pill soon", text: due + " due" }) : null);
    });
    mount(header("Assets"),
      section("Assets", rows, rows.length) ||
        empty("No assets yet", "Group your jobs, plans and meters by what they belong to: House, Car, Boiler, Garden…",
          el("a", { class: "btn", href: "#/new/asset", text: "Add an asset" })),
      section("Meters", db.meters.map(meterRow), db.meters.length) ||
        el("div", { style: "margin-top:12px" }, empty("No meters yet", "A meter is anything you read or measure: car km, engine hours, brake pad thickness, tyre tread.",
          el("a", { class: "btn ghost", href: "#/new/meter", text: "Add a meter" }))));
  }
  function meterRow(m) {
    var c = HM.latest(m);
    return el("div", { class: "row" },
      el("a", { href: "#/meter/" + m.id }, el("b", { text: m.name }),
        el("span", { class: "muted", text: [assetName(m.assetId), c ? withUnit(c.value, m.unit) + " · " + fmtDate(c.date) : "No readings"].filter(Boolean).join(" · ") })),
      el("button", { type: "button", class: "btn small ghost", text: "+ Reading", onclick: function () { readingSheet(m); } }));
  }

  function renderAsset(id) {
    var a = byId("assets", id);
    if (!a) return notFound();
    setFab(function () {
      addMenu([
        ["Job", "One-off task for " + a.name, function () { go("#/new/job?asset=" + a.id); }],
        ["Planned activity", "Repeating maintenance for " + a.name, function () { go("#/new/plan?asset=" + a.id); }],
        ["Meter", "Something on " + a.name + " you read or measure", function () { go("#/new/meter?asset=" + a.id); }]]);
    });
    var plans = db.plans.filter(function (p) { return p.assetId === a.id; }).map(function (p) { return { item: p, st: planStatus(p) }; }).sort(sortByStatus);
    var jobs = db.jobs.filter(function (j) { return j.assetId === a.id && !j.done; }).map(function (j) { return { item: j, st: jobStatus(j) }; }).sort(sortByStatus);
    var done = db.jobs.filter(function (j) { return j.assetId === a.id && j.done; }).length;
    var meters = db.meters.filter(function (m) { return m.assetId === a.id; });
    mount(header("", "#/assets"),
      el("h2", { text: a.name }),
      a.notes ? el("div", { class: "notes muted", text: a.notes }) : null,
      section("Meters", meters.map(meterRow)),
      section("Planned", plans.map(function (x) { return planRow(x.item, false); })),
      section("Open jobs", jobs.map(function (x) { return jobRow(x.item, false); })),
      !plans.length && !jobs.length && !meters.length ? el("p", { class: "muted", text: "Nothing here yet. Use + Add to add jobs, plans or meters for " + a.name + "." }) : null,
      done ? el("p", { class: "muted", text: done + " completed job" + (done > 1 ? "s" : "") + " (see Jobs › Done)" }) : null,
      el("div", { class: "actions" }, el("a", { class: "btn ghost", href: "#/edit/asset/" + a.id, text: "Edit asset" })));
  }

  function renderMeter(id) {
    var m = byId("meters", id);
    if (!m) return notFound();
    setFab(null);
    var c = HM.latest(m), r = HM.rate(m);
    var readings = HM.sortedReadings(m).reverse();
    var plans = db.plans.filter(function (p) { return p.meterId === m.id; });
    mount(header("", "#/assets"),
      el("div", { class: "muted", text: assetName(m.assetId) }),
      el("h2", { text: m.name }),
      el("div", { class: "card" },
        el("div", { class: "big", text: c ? withUnit(c.value, m.unit) : "–" }),
        el("div", { class: "muted", text: c ? "Read " + fmtDate(c.date, true) + (r != null ? " · " + rateText(r, m.unit) : "") : "No readings yet" })),
      el("div", { class: "actions" },
        el("button", { type: "button", class: "btn", text: "+ Log reading", onclick: function () { readingSheet(m); } }),
        el("a", { class: "btn ghost", href: "#/edit/meter/" + m.id, text: "Edit" })),
      section("Used by", plans.map(function (p) { return planRow(p); })),
      el("div", { class: "lab" }, "Readings", el("span", { class: "count", text: String(readings.length) })),
      readings.length ? el("div", { class: "list" }, readings.map(function (x) {
        return el("div", { class: "row" },
          el("div", { style: "flex:1;min-width:0" }, el("b", { text: withUnit(x.value, m.unit) }),
            el("span", { class: "muted", text: fmtDate(x.date, true) + (x.note ? " · " + x.note : "") })),
          el("button", { type: "button", class: "donebtn", text: "✕", "aria-label": "Delete reading",
            onclick: function () { if (confirm("Delete this reading?")) { m.readings = m.readings.filter(function (y) { return y !== x; }); save(); route(); } } }));
      })) : el("p", { class: "muted", text: "Log readings now and then. With two or more, the app works out your usage and projects when each plan is due." }));
  }

  // ---------- forms ----------
  function assetPicker(selected) {
    var sel = el("select", {},
      el("option", { value: "", text: "None" }),
      db.assets.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (a) { return el("option", { value: a.id, text: a.name }); }),
      el("option", { value: "__new", text: "+ New asset…" }));
    sel.value = selected || "";
    var name = el("input", { type: "text", placeholder: "New asset name, e.g. Car", maxlength: 60, hidden: true });
    sel.addEventListener("change", function () { name.hidden = sel.value !== "__new"; if (!name.hidden) name.focus(); });
    return {
      node: field("Asset", el("div", {}, sel, el("div", { style: "margin-top:6px" }, name))),
      value: function () {
        if (sel.value !== "__new") return sel.value || null;
        var n = name.value.trim(); if (!n) return null;
        var a = stamp({ id: uid(), name: n, notes: "" }); db.assets.push(a); return a.id;
      }
    };
  }
  function formActions(onSave, onDelete) {
    return el("div", { class: "actions" },
      onDelete ? el("button", { type: "button", class: "btn danger", text: "Delete", onclick: onDelete }) : null,
      el("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: function () { goBack(); } }),
      el("button", { type: "submit", class: "btn", text: "Save" }));
  }
  function form(onSave) {
    var f = el("form", { class: "form", novalidate: true, onsubmit: function (e) { e.preventDefault(); onSave(); } });
    for (var i = 1; i < arguments.length; i++) add(f, arguments[i]);
    return f;
  }

  function renderJobForm(id, q) {
    var j = id ? byId("jobs", id) : null;
    if (id && !j) return notFound();
    setFab(null);
    j = j || { priority: "normal", assetId: q.asset || null };
    var title = el("input", { type: "text", value: j.title || "", required: true, maxlength: 120, placeholder: "e.g. Fix dripping kitchen tap" });
    var asset = assetPicker(j.assetId);
    var due = el("input", { type: "date", value: j.due || "" });
    var high = el("input", { type: "checkbox", checked: j.priority === "high" });
    var notes = el("textarea", { rows: 4, placeholder: "Details, parts, measurements…", value: j.notes || "" });
    mount(header("", j.id ? "#/job/" + j.id : "#/jobs"),
      el("h2", { text: j.id ? "Edit job" : "New job" }),
      form(function () {
        if (!title.value.trim()) { toast("Give the job a name"); title.focus(); return; }
        j.title = title.value.trim(); j.assetId = asset.value(); j.due = due.value || null;
        j.priority = high.checked ? "high" : "normal"; j.notes = notes.value.trim();
        if (!j.id) { j.id = uid(); j.done = false; db.jobs.push(j); }
        stamp(j); save(); toast("Saved"); go("#/job/" + j.id, true);
      },
        field("What needs doing", title),
        asset.node,
        field("Complete by", due, "Leave empty for no fixed date."),
        el("label", { class: "check" }, high, "High priority"),
        field("Notes", notes),
        formActions(null, j.id ? function () {
          if (!confirm("Delete this job?")) return;
          remove("jobs", j.id); save(); toast("Deleted"); go("#/jobs", true);
        } : null)));
  }

  function radio(name, options, value, onchange) {
    var wrap = el("div", { class: "radio" });
    options.forEach(function (o) {
      var input = el("input", { type: "radio", name: name, value: o[0], checked: o[0] === value });
      var lab = el("label", { class: o[0] === value ? "on" : "" }, input, el("span", {}, o[1], o[2] ? el("span", { class: "muted", text: o[2] }) : null));
      input.addEventListener("change", function () {
        wrap.querySelectorAll("label").forEach(function (l) { l.className = ""; });
        lab.className = "on"; onchange && onchange(o[0]);
      });
      wrap.appendChild(lab);
    });
    wrap.get = function () { var c = wrap.querySelector("input:checked"); return c ? c.value : null; };
    return wrap;
  }
  function renderPlanForm(id, q) {
    var p = id ? byId("plans", id) : null;
    if (id && !p) return notFound();
    setFab(null);
    var isNew = !p;
    p = p || { kind: "time", every: 6, unit: "weeks", basis: "schedule", assetId: q.asset || null, dates: [], direction: "below" };
    var kind = p.kind;
    var dates = (p.dates || []).slice();

    var title = el("input", { type: "text", value: p.title || "", maxlength: 120, placeholder: "e.g. Clean gutters, Service car" });
    var asset = assetPicker(p.assetId);
    var notes = el("textarea", { rows: 4, placeholder: "Checklist, parts, torque settings, supplier…", value: p.notes || "" });
    var paused = el("input", { type: "checkbox", checked: !!p.paused });

    // time
    var tEvery = el("input", { type: "number", min: 1, step: 1, inputmode: "numeric", value: p.kind === "time" ? p.every : 6 });
    var tUnit = el("select", {}, ["days", "weeks", "months", "years"].map(function (u) { return el("option", { value: u, text: u }); }));
    tUnit.value = p.kind === "time" ? p.unit : "weeks";
    var basisOpts = function (what) {
      return [["schedule", "Planned " + what, "Keeps a fixed rhythm. Doing it late doesn't push the next one back."],
              ["completion", "When it was last done", "The next one counts from the day (or reading) you actually did it."]];
    };
    var tBasis = radio("tbasis", basisOpts("date"), p.kind === "time" ? p.basis : "schedule");
    var tNext = el("input", { type: "date", value: p.kind === "time" ? p.nextDue : "" });
    function suggestNext() { if (!tNext.value || tNext.dataset.auto) { tNext.value = HM.addInterval(today(), Number(tEvery.value) || 1, tUnit.value); tNext.dataset.auto = "1"; } }
    tNext.addEventListener("input", function () { delete tNext.dataset.auto; });
    tEvery.addEventListener("input", suggestNext); tUnit.addEventListener("change", suggestNext);
    if (!tNext.value) suggestNext();

    // dates
    var dList = el("div", { class: "chips" });
    var dInput = el("input", { type: "date" });
    function drawDates() {
      dList.textContent = "";
      dates.sort().forEach(function (md) {
        dList.appendChild(el("button", { type: "button", class: "chip on", text: fmtMD(md) + "  ✕", "aria-label": "Remove " + fmtMD(md),
          onclick: function () { dates = dates.filter(function (x) { return x !== md; }); drawDates(); } }));
      });
      if (!dates.length) dList.appendChild(el("span", { class: "muted", text: "No dates yet" }));
    }
    drawDates();
    var dAdd = el("button", { type: "button", class: "btn ghost fit", text: "Add", onclick: function () {
      if (!dInput.value) { toast("Pick a date first"); return; }
      var md = dInput.value.slice(5);
      if (dates.indexOf(md) === -1) dates.push(md);
      dInput.value = ""; drawDates();
    } });

    // meter / condition
    function meterPick(selected) {
      var s = el("select", {},
        db.meters.map(function (m) { return el("option", { value: m.id, text: m.name + (m.assetId ? " · " + assetName(m.assetId) : "") + " (" + m.unit + ")" }); }),
        el("option", { value: "__new", text: "+ New meter…" }));
      s.value = selected && byId("meters", selected) ? selected : db.meters.length ? db.meters[0].id : "__new";
      return s;
    }
    function newMeterFields(placeholder) {
      var nm = {
        name: el("input", { type: "text", placeholder: placeholder, maxlength: 60 }),
        unit: el("input", { type: "text", placeholder: "km, h, mm…", maxlength: 12 }),
        value: el("input", { type: "number", step: "any", inputmode: "decimal", placeholder: "Current reading" })
      };
      nm.box = el("div", { class: "box", style: "background:var(--bg)" },
        el("div", { class: "inline" }, field("New meter name", nm.name), el("div", { style: "flex:0 0 30%" }, field("Unit", nm.unit))),
        field("Reading today", nm.value));
      return nm;
    }
    var mNew = newMeterFields("e.g. Odometer, Engine hours"), cNew = newMeterFields("e.g. Front brake pads, Tyre tread");
    var mPick = meterPick(p.meterId), cPick = meterPick(p.meterId);
    var mEvery = el("input", { type: "number", min: 0, step: "any", inputmode: "decimal", value: p.kind === "meter" ? p.every : "", placeholder: "e.g. 10000" });
    var mBasis = radio("mbasis", basisOpts("reading"), p.kind === "meter" ? p.basis : "completion");
    var mNext = el("input", { type: "number", step: "any", inputmode: "decimal", value: p.kind === "meter" ? p.nextAt : "" });
    var mHint = el("div", { class: "hint" });
    var capEvery = el("input", { type: "number", min: 1, step: 1, inputmode: "numeric", value: p.capEvery || "", placeholder: "optional" });
    var capUnit = el("select", {}, ["weeks", "months", "years"].map(function (u) { return el("option", { value: u, text: u }); }));
    capUnit.value = p.capUnit || "months";
    var capNext = el("input", { type: "date", value: p.capEvery ? p.nextDue : "" });
    var capNextWrap = field("Time limit: next due by", capNext);
    function updCap() {
      capNextWrap.hidden = !capEvery.value;
      if (capEvery.value && (!capNext.value || capNext.dataset.auto)) {
        capNext.value = HM.addInterval(today(), Number(capEvery.value), capUnit.value); capNext.dataset.auto = "1";
      }
    }
    capNext.addEventListener("input", function () { delete capNext.dataset.auto; });
    capEvery.addEventListener("input", updCap); capUnit.addEventListener("change", updCap); updCap();
    function updMeter() {
      mNew.box.hidden = mPick.value !== "__new";
      var m = byId("meters", mPick.value), c = HM.latest(m);
      mHint.textContent = c ? "Latest reading: " + withUnit(c.value, m.unit) + " on " + fmtDate(c.date) : "";
      if ((mNext.value === "" || mNext.dataset.auto) && mEvery.value !== "") {
        var base = c ? Number(c.value) : Number(mNew.value.value) || 0;
        mNext.value = base + Number(mEvery.value); mNext.dataset.auto = "1";
      }
    }
    mNext.addEventListener("input", function () { delete mNext.dataset.auto; });
    [mPick, mEvery, mNew.value].forEach(function (n) { n.addEventListener("input", updMeter); n.addEventListener("change", updMeter); });
    updMeter();

    var cDir = el("select", {}, el("option", { value: "below", text: "falls below" }), el("option", { value: "above", text: "rises above" }));
    cDir.value = p.direction || "below";
    var cLimit = el("input", { type: "number", step: "any", inputmode: "decimal", value: p.kind === "condition" ? p.limit : "", placeholder: "e.g. 3" });
    var cWarn = el("input", { type: "number", step: "any", min: 0, inputmode: "decimal", value: p.kind === "condition" ? p.warn : "", placeholder: "e.g. 1" });
    function updCond() { cNew.box.hidden = cPick.value !== "__new"; }
    cPick.addEventListener("change", updCond); updCond();

    var boxes = {
      time: el("div", { class: "box" },
        field("Repeat", el("div", { class: "inline" }, el("span", { class: "fit", text: "Every" }), tEvery, tUnit)),
        field("Count the next one from", tBasis),
        field(isNew ? "First due" : "Next due", tNext)),
      dates: el("div", { class: "box" },
        field("Every year on", el("div", {}, dList)),
        field("Add a date", el("div", { class: "inline" }, dInput, dAdd), "Only the day and month are used, e.g. 15 Apr and 15 Oct for spring and autumn.")),
      meter: el("div", { class: "box" },
        field("Meter", mPick), mNew.box,
        field("Repeat every", mEvery),
        field("Count the next one from", mBasis),
        field("Next due at reading", mNext), mHint,
        field("Also due after (whichever comes first)", el("div", { class: "inline" }, capEvery, capUnit), "Like car servicing: every 15,000 km or 12 months."),
        capNextWrap),
      condition: el("div", { class: "box" },
        field("Measured value", cPick), cNew.box,
        field("Due when it", el("div", { class: "inline" }, cDir, cLimit)),
        field("Warn me when within", cWarn, "Shows as due soon this close to the limit. The app also projects the date from your measurements.")),
    };
    var KINDS = [["time", "Interval"], ["dates", "Dates"], ["meter", "Meter"], ["condition", "Condition"]];
    var KIND_HINT = {
      time: "Repeats every so many days, weeks, months or years.",
      dates: "Repeats on the same dates every year.",
      meter: "Repeats by usage: km, engine hours, cycles…",
      condition: "Due when a measurement reaches a limit: brake pad wear, tyre tread, pressure…"
    };
    var kindHint = el("div", { class: "hint" });
    var seg = el("div", { class: "seg", role: "tablist" });
    function setKind(k) {
      kind = k;
      seg.querySelectorAll("button").forEach(function (b) { b.className = b.dataset.k === k ? "on" : ""; });
      Object.keys(boxes).forEach(function (x) { boxes[x].hidden = x !== k; });
      kindHint.textContent = KIND_HINT[k];
    }
    KINDS.forEach(function (k) { seg.appendChild(el("button", { type: "button", "data-k": k[0], text: k[1], onclick: function () { setKind(k[0]); } })); });
    setKind(kind);

    function resolveMeter(pick, newMeter) {
      if (pick.value !== "__new") return byId("meters", pick.value);
      var n = newMeter.name.value.trim(), u = newMeter.unit.value.trim();
      if (!n || !u) { toast("Name the new meter and its unit"); newMeter.name.focus(); return null; }
      var m = stamp({ id: uid(), name: n, unit: u, kind: kind === "condition" ? "measure" : "counter", assetId: null, readings: [] });
      if (newMeter.value.value !== "") m.readings.push({ id: uid(), date: today(), value: Number(newMeter.value.value), t: Date.now() });
      return m;
    }

    function onSave() {
      if (!title.value.trim()) { toast("Give the activity a name"); title.focus(); return; }
      var out = { kind: kind }, m = null;
      if (kind === "time") {
        if (!(Number(tEvery.value) > 0)) { toast("Set how often it repeats"); tEvery.focus(); return; }
        if (!tNext.value) { toast("Set when it is next due"); tNext.focus(); return; }
        out.every = Number(tEvery.value); out.unit = tUnit.value; out.basis = tBasis.get();
        out.nextDue = tNext.value; out.anchor = tNext.value;
      } else if (kind === "dates") {
        if (!dates.length) { toast("Add at least one date"); dInput.focus(); return; }
        out.dates = dates.slice().sort();
        var same = p.kind === "dates" && JSON.stringify(p.dates) === JSON.stringify(out.dates);
        out.nextDue = same ? p.nextDue : HM.nextYearlyDate(out.dates, HM.addDays(today(), -1));
      } else if (kind === "meter") {
        if (!(Number(mEvery.value) > 0)) { toast("Set how many units between services"); mEvery.focus(); return; }
        m = resolveMeter(mPick, mNew); if (!m) return;
        out.meterId = m.id; out.every = Number(mEvery.value); out.basis = mBasis.get();
        var c = HM.latest(m);
        out.nextAt = mNext.value !== "" ? Number(mNext.value) : (c ? Number(c.value) : 0) + out.every;
        out.capEvery = capEvery.value ? Number(capEvery.value) : null;
        out.capUnit = out.capEvery ? capUnit.value : null;
        out.nextDue = out.capEvery ? (capNext.value || HM.addInterval(today(), out.capEvery, out.capUnit)) : null;
      } else {
        if (cLimit.value === "") { toast("Set the limit"); cLimit.focus(); return; }
        m = resolveMeter(cPick, cNew); if (!m) return;
        out.meterId = m.id; out.direction = cDir.value; out.limit = Number(cLimit.value);
        out.warn = cWarn.value === "" ? 0 : Number(cWarn.value);
      }
      ["every", "unit", "basis", "nextDue", "anchor", "dates", "meterId", "nextAt", "capEvery", "capUnit", "direction", "limit", "warn"]
        .forEach(function (k) { delete p[k]; });
      Object.assign(p, out);
      p.title = title.value.trim(); p.assetId = asset.value(); p.notes = notes.value.trim(); p.paused = paused.checked;
      if (m && !byId("meters", m.id)) { m.assetId = p.assetId; db.meters.push(m); }
      if (isNew) { p.id = uid(); db.plans.push(p); }
      stamp(p); save(); toast("Saved"); go("#/plan/" + p.id, true);
    }

    mount(header("", isNew ? "#/plans" : "#/plan/" + p.id),
      el("h2", { text: isNew ? "New planned activity" : "Edit planned activity" }),
      form(onSave,
        field("Activity", title),
        asset.node,
        field("Repeats by", el("div", {}, seg, kindHint)),
        boxes.time, boxes.dates, boxes.meter, boxes.condition,
        field("Instructions", notes),
        isNew ? null : el("label", { class: "check" }, paused, "Paused (hidden from Today)"),
        formActions(onSave, isNew ? null : function () {
          if (!confirm("Delete this planned activity and its history? Corrective jobs it created are kept.")) return;
          remove("plans", p.id);
          db.completions = db.completions.filter(function (c) { return c.planId !== p.id; });
          save(); toast("Deleted"); go("#/plans", true);
        })));
  }

  function renderMeterForm(id, q) {
    var m = id ? byId("meters", id) : null;
    if (id && !m) return notFound();
    setFab(null);
    var isNew = !m;
    m = m || { kind: "counter", assetId: q.asset || null, readings: [] };
    var name = el("input", { type: "text", value: m.name || "", maxlength: 60, placeholder: "e.g. Odometer, Front brake pads" });
    var unit = el("input", { type: "text", value: m.unit || "", maxlength: 12, placeholder: "km, h, mm, bar…" });
    var asset = assetPicker(m.assetId);
    var kind = radio("mkind", [
      ["counter", "Counter", "Only goes up: km, engine hours, cycles"],
      ["measure", "Measurement", "Goes up or down: wear, thickness, pressure"]], m.kind || "counter");
    var first = el("input", { type: "number", step: "any", inputmode: "decimal", placeholder: "optional" });
    mount(header("", isNew ? "#/assets" : "#/meter/" + m.id),
      el("h2", { text: isNew ? "New meter" : "Edit meter" }),
      form(function () {
        if (!name.value.trim() || !unit.value.trim()) { toast("Give the meter a name and a unit"); (name.value.trim() ? unit : name).focus(); return; }
        m.name = name.value.trim(); m.unit = unit.value.trim(); m.assetId = asset.value(); m.kind = kind.get();
        if (isNew) {
          m.id = uid();
          if (first.value !== "") m.readings.push({ id: uid(), date: today(), value: Number(first.value), t: Date.now() });
          db.meters.push(m);
        }
        stamp(m); save(); toast("Saved"); go("#/meter/" + m.id, true);
      },
        field("Name", name), field("Unit", unit), asset.node, field("Type", kind),
        isNew ? field("Reading today", first) : null,
        formActions(null, isNew ? null : function () {
          var used = db.plans.filter(function (p) { return p.meterId === m.id; });
          if (used.length) { alert("This meter is used by: " + used.map(function (p) { return p.title; }).join(", ") + ". Delete or change those plans first."); return; }
          if (!confirm("Delete this meter and all its readings?")) return;
          remove("meters", m.id); save(); toast("Deleted"); go("#/assets", true);
        })));
  }

  function renderAssetForm(id) {
    var a = id ? byId("assets", id) : null;
    if (id && !a) return notFound();
    setFab(null);
    var isNew = !a;
    a = a || {};
    var name = el("input", { type: "text", value: a.name || "", maxlength: 60, placeholder: "e.g. Car, Boiler, Garden" });
    var notes = el("textarea", { rows: 4, value: a.notes || "", placeholder: "Model, serial number, where it is, warranty…" });
    mount(header("", isNew ? "#/assets" : "#/asset/" + a.id),
      el("h2", { text: isNew ? "New asset" : "Edit asset" }),
      form(function () {
        if (!name.value.trim()) { toast("Give the asset a name"); name.focus(); return; }
        a.name = name.value.trim(); a.notes = notes.value.trim();
        if (isNew) { a.id = uid(); db.assets.push(a); }
        stamp(a); save(); toast("Saved"); go("#/asset/" + a.id, true);
      },
        field("Name", name), field("Details", notes),
        formActions(null, isNew ? null : function () {
          if (!confirm("Delete " + a.name + "? Its jobs, plans and meters are kept, without an asset.")) return;
          ["jobs", "plans", "meters"].forEach(function (k) { db[k].forEach(function (x) { if (x.assetId === a.id) x.assetId = null; }); });
          remove("assets", a.id); save(); toast("Deleted"); go("#/assets", true);
        })));
  }

  // ---------- More: settings, backup ----------
  function applyTheme() {
    var t = db.settings.theme;
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
    else document.documentElement.removeAttribute("data-theme");
    var dark = t === "dark" || (t !== "light" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#121418" : "#ffffff");
  }

  function exportBackup() {
    var stampDate = today();
    var payload = JSON.stringify({ app: "home-maintenance", schema: db.schema, exportedAt: new Date().toISOString(), data: db }, null, 1);
    var name = "home-maintenance-" + stampDate + ".json";
    function done() { db.settings.lastBackup = new Date().toISOString(); save(); route(); }
    var file;
    try { file = new File([payload], name, { type: "application/json" }); } catch (e) { file = null; }
    // On phones, the share sheet lets you save to Files, iCloud Drive, Google Drive or send it to yourself.
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: "Home Maintenance backup" }).then(done).catch(function (e) {
        if (e && e.name !== "AbortError") download();
      });
    } else download();
    function download() {
      var a = el("a", { href: URL.createObjectURL(new Blob([payload], { type: "application/json" })), download: name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      done();
    }
  }
  function importBackup(fileInput) {
    var f = fileInput.files && fileInput.files[0];
    if (!f) return;
    f.text().then(function (txt) {
      var j = JSON.parse(txt), d = j && j.data ? j.data : j;
      if (!d || !Array.isArray(d.plans) || !Array.isArray(d.jobs)) throw new Error("This isn't a Home Maintenance backup.");
      var counts = d.plans.length + " planned, " + d.jobs.length + " jobs, " + (d.meters || []).length + " meters";
      if (!confirm("Replace everything on this phone with the backup (" + counts + ")?")) return;
      var keepTheme = db.settings.theme;
      db = normalise(d); db.settings.theme = db.settings.theme || keepTheme;
      save(); applyTheme(); toast("Restored"); go("#/", true); route();
    }).catch(function (e) { alert("Couldn't restore: " + e.message); }).then(function () { fileInput.value = ""; });
  }

  function renderMore() {
    setFab(null);
    var lb = db.settings.lastBackup;
    var age = lb ? HM.daysBetween(lb.slice(0, 10), today()) : null;
    var hasData = db.plans.length + db.jobs.length + db.meters.length + db.assets.length > 0;
    var file = el("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: function () { importBackup(file); } });
    var standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone;
    var persisted = el("span", { class: "muted" });
    if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then(function (ok) {
      persisted.textContent = ok ? "This phone has been asked to keep the data permanently." : standalone ? "" : "Install the app so the browser keeps your data.";
    });
    mount(header("More"),
      el("div", { class: "lab", text: "Backup" }),
      el("div", { class: "card" },
        el("p", { style: "margin-top:0" }, el("b", { text: "Your data is saved on this phone only." }),
          " Back it up now and then, and before changing phones."),
        el("p", { class: age == null || age > 30 ? "" : "muted" }, hasData
          ? (lb ? "Last backup: " + fmtDate(lb.slice(0, 10), true) + (age > 30 ? " (over a month ago)" : "") : "Not backed up yet.") : "Nothing to back up yet."),
        el("div", { class: "actions" },
          el("button", { type: "button", class: "btn", text: "Back up", disabled: !hasData, onclick: exportBackup }),
          el("button", { type: "button", class: "btn ghost", text: "Restore…", onclick: function () { file.click(); } })),
        file, persisted),
      el("div", { class: "lab", text: "Appearance" }),
      themeSeg(),
      el("div", { class: "lab", text: "Due soon means within" }),
      soonSeg(),
      el("p", { class: "muted", text: "Items within this window show as due soon on Today. Meter and condition plans also use it with their projected dates." }),
      el("div", { class: "lab", text: "Install" }),
      el("div", { class: "card" },
        standalone ? el("p", { style: "margin:0", text: "Installed. It works without signal." }) : [
          el("p", { style: "margin-top:0" }, el("b", { text: "iPhone: " }), "Safari › Share › Add to Home Screen"),
          el("p", { style: "margin-bottom:0" }, el("b", { text: "Android: " }), "Chrome menu › Install app")]),
      el("div", { class: "lab", text: "Data" }),
      el("div", { class: "actions" },
        hasData ? null : el("button", { type: "button", class: "btn ghost", text: "Load example data", onclick: loadExample }),
        hasData ? el("button", { type: "button", class: "btn danger", text: "Erase all data", onclick: function () {
          if (!confirm("Erase all jobs, plans, meters and history from this phone? This can't be undone unless you have a backup.")) return;
          var theme = db.settings.theme; db = blank(); db.settings.theme = theme; save(); toast("Erased"); go("#/");
        } }) : null),
      el("p", { class: "muted", style: "margin-top:24px", text: "Home Maintenance v" + APP_VERSION + " · works offline · no account, no tracking" }));
  }
  function themeSeg() {
    var s = el("div", { class: "seg" });
    [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].forEach(function (o) {
      s.appendChild(el("button", { type: "button", class: db.settings.theme === o[0] ? "on" : "", text: o[1], onclick: function () {
        db.settings.theme = o[0]; save(); applyTheme(); route();
      } }));
    });
    return s;
  }
  function soonSeg() {
    var s = el("div", { class: "seg" });
    [7, 14, 30].forEach(function (n) {
      s.appendChild(el("button", { type: "button", class: soonDays() === n ? "on" : "", text: n + " days", onclick: function () {
        db.settings.soonDays = n; save(); route();
      } }));
    });
    return s;
  }

  // ---------- example data ----------
  function loadExample() {
    var t = today(), d = HM.addDays, now = Date.now();
    var house = { id: uid(), name: "House", notes: "" }, car = { id: uid(), name: "Car", notes: "" }, garden = { id: uid(), name: "Garden", notes: "" };
    var boiler = { id: uid(), name: "Boiler", notes: "Gas combi, in the utility room" };
    var odo = { id: uid(), name: "Odometer", unit: "km", kind: "counter", assetId: car.id, readings: [
      { id: uid(), date: d(t, -300), value: 41200, t: now }, { id: uid(), date: d(t, -180), value: 45900, t: now },
      { id: uid(), date: d(t, -60), value: 50300, t: now }, { id: uid(), date: d(t, -5), value: 52450, t: now }] };
    var pads = { id: uid(), name: "Front brake pads", unit: "mm", kind: "measure", assetId: car.id, readings: [
      { id: uid(), date: d(t, -300), value: 9, t: now }, { id: uid(), date: d(t, -120), value: 6.5, t: now },
      { id: uid(), date: d(t, -5), value: 4.6, t: now }] };
    var plans = [
      { title: "Test smoke alarms", assetId: house.id, kind: "time", every: 1, unit: "months", basis: "schedule", nextDue: d(t, -2), anchor: d(t, -2), notes: "Press the test button on each alarm: hall, landing, kitchen." },
      { title: "Top up water softener salt", assetId: house.id, kind: "time", every: 6, unit: "weeks", basis: "completion", nextDue: d(t, 9), notes: "" },
      { title: "Service boiler", assetId: boiler.id, kind: "time", every: 1, unit: "years", basis: "completion", nextDue: d(t, 75), notes: "Book a Gas Safe engineer. Ask for the flue gas analysis printout." },
      { title: "Clean gutters", assetId: house.id, kind: "dates", dates: ["04-15", "10-15"], notes: "Check downpipes run clear afterwards." },
      { title: "Service car", assetId: car.id, kind: "meter", meterId: odo.id, every: 15000, basis: "completion", nextAt: 55000, capEvery: 12, capUnit: "months", nextDue: d(t, 140), notes: "Oil, oil filter, air filter, check brakes." },
      { title: "Replace front brake pads", assetId: car.id, kind: "condition", meterId: pads.id, direction: "below", limit: 3, warn: 1, notes: "Measure the inner pad, it wears faster." },
      { title: "Sharpen mower blade", assetId: garden.id, kind: "dates", dates: ["03-20"], notes: "" }
    ].map(function (p) { p.id = uid(); if (p.kind === "dates") HM.initPlan(p, {}, t); return stamp(p); });
    var smoke = plans[0];
    var comp = { id: uid(), planId: smoke.id, date: d(t, -33), notes: "Landing alarm chirping: battery low.", t: now };
    var corr = { id: uid(), title: "Replace battery in landing smoke alarm", notes: comp.notes, due: d(t, 3), priority: "high",
      assetId: house.id, done: false, fromPlanId: smoke.id, fromCompletionId: comp.id };
    comp.correctiveJobId = corr.id;
    var jobs = [corr,
      { id: uid(), title: "Fix dripping kitchen tap", notes: "Probably the cartridge. 35 mm ceramic.", due: d(t, 12), priority: "normal", assetId: house.id, done: false },
      { id: uid(), title: "Repaint garden fence", notes: "", due: null, priority: "normal", assetId: garden.id, done: false }
    ].map(stamp);
    db.assets = db.assets.concat([house, car, garden, boiler].map(stamp));
    db.meters = db.meters.concat([odo, pads].map(stamp));
    db.plans = db.plans.concat(plans);
    db.jobs = db.jobs.concat(jobs);
    db.completions.push(stamp(comp));
    save(); toast("Example data loaded"); go("#/"); route();
  }

  // ---------- router ----------
  function notFound() {
    setFab(null);
    mount(header("", "#/"), empty("Not found", "It may have been deleted.", el("a", { class: "btn", href: "#/", text: "Go to Today" })));
  }
  var NAV = { "": "today", jobs: "jobs", job: "jobs", plans: "plans", plan: "plans", assets: "assets", asset: "assets", meter: "assets", more: "more" };
  function route() {
    var h = (location.hash || "#/").replace(/^#\/?/, "");
    var qs = h.split("?"), parts = qs[0].split("/"), q = {};
    (qs[1] || "").split("&").forEach(function (kv) { var p = kv.split("="); if (p[0]) q[p[0]] = decodeURIComponent(p[1] || ""); });
    var top = parts[0];
    var navKey = NAV[top] || (top === "new" || top === "edit" ? NAV[parts[1] + "s"] || NAV[parts[1]] : null);
    document.querySelectorAll(".nav a").forEach(function (a) { a.classList.toggle("on", a.dataset.nav === navKey); });
    var forms = { job: renderJobForm, plan: renderPlanForm, meter: renderMeterForm, asset: renderAssetForm };
    if (top === "") renderToday();
    else if (top === "jobs") renderJobs(parts[1]);
    else if (top === "job") renderJob(parts[1]);
    else if (top === "plans") renderPlans();
    else if (top === "plan") renderPlan(parts[1]);
    else if (top === "assets") renderAssets();
    else if (top === "asset") renderAsset(parts[1]);
    else if (top === "meter") renderMeter(parts[1]);
    else if (top === "more") renderMore();
    else if (top === "new" && forms[parts[1]]) forms[parts[1]](null, q);
    else if (top === "edit" && forms[parts[1]]) forms[parts[1]](parts[2], q);
    else notFound();
  }
  window.addEventListener("hashchange", function () {
    var h = curHash();
    if (replacing) stack[stack.length - 1] = h;
    else if (stack.length > 1 && stack[stack.length - 2] === h) stack.pop();
    else stack.push(h);
    replacing = false;
    route();
  });
  // Data changed in another tab: reload it.
  window.addEventListener("storage", function (e) { if (e.key === KEY) { db = load(); route(); } });
  // Coming back to the app on a new day: refresh what's due.
  var shownDay = today();
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && today() !== shownDay) { shownDay = today(); route(); }
  });
  try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme); } catch (e) { /* old Safari */ }

  applyTheme();
  route();
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
})();
