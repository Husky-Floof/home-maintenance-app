# Home Maintenance

A small CMMS (maintenance management system) for the home, the car and the
garden, in your phone's browser. It installs from the browser (no app store),
works offline, and keeps all data on your phone.

## Use it

Open the site once with signal, then install it:

- **iPhone:** Safari › Share › Add to Home Screen
- **Android:** Chrome menu › Install app

Install it rather than bookmarking it. iOS can clear a plain browser tab's
data after a few weeks without use. Back up from **More › Backup Local** now and
then, and before changing phones.

## What it does

| Screen | What's on it |
|---|---|
| **Today** | Overdue, due soon (7/14/30 days, set under More), needs a reading, next 2 months, undated jobs |
| **Jobs** | One-off jobs, with an optional complete-by date and priority. Open and done |
| **Planned** | Repeating maintenance, grouped by asset, with full history |
| **Objects** | The object tree (House › Kitchen › Dishwasher, Car › Brakes) and meters with readings |
| **More** | App notes, backup and restore (file or private GitHub repo), theme, due-soon window, example data |

### Object tree

Every object can sit inside another one (its *Parent*), like a technical object
structure. Things that don't belong inside anything, like House or Car, are
ticked as *top-level objects*. An object with neither shows a warning icon until
you choose a parent. Branches expand and collapse, and the phone remembers which
are open. Objects are chosen from a collapsible tree with search. Jobs, plans and meters attach to any level. An object's page rolls up
everything inside it, with due counts per branch, and shows a breadcrumb back up
the tree. Deleting an object moves its contents up one level.

### Planned activities repeat by

- **Interval:** every N days, weeks, months or years.
- **Dates:** on fixed dates every year, e.g. 15 Apr and 15 Oct.
- **Meter:** every N units (km, hours, cycles), optionally *or every N months,
  whichever comes first*. Due date projected from your usage.
- **Condition:** when a measured value falls below or rises above a limit
  (brake pads < 3 mm), with a warning margin and a projected date.

Interval and meter plans count the next one either from the **planned date or
reading** (fixed rhythm; doing it late doesn't push the next one back) or from
**when it was last done**.

### Not done: skip or postpone

- **Schedule-based plans** (interval, dates, meter): *Not done…* closes this
  cycle as skipped, with a reason. The next planned slot becomes due. A
  corrective job can be raised. Skips are history only and never count as
  "last done".
- **Condition plans:** *Postpone…* to a recheck date (+1 week, +2 weeks,
  +1 month, +3 months or a date you pick). Logging a new reading ends the
  postponement early.

### Completing an activity

Tick ✓ and record the date, the meter reading (if the plan uses one) and your
observations. Tick *Create a corrective job* to raise a one-off job from what you
found. It links back to the plan and the completion it came from. Jobs can get
follow-up jobs the same way.

### App notes

The ✎ Note button on every screen saves a quick fix, change or idea about the app
itself, with the page and section it was written on. **More › App notes** lists
them, with **Copy all** to paste the list into a Claude session, and **Delete all**
once they're handed over. They stay on that phone (localStorage, key `hm:notes`)
and aren't touched by backup, restore or *Erase all data*.

## Backup

- **Backup Local:** More › Backup Local writes one JSON file with everything except
  app notes.
  On a phone it opens the share sheet (Files, iCloud, Drive, mail). Restore file
  loads it back.
- **GitHub:** More › GitHub backup saves the same JSON into a **private**
  repository, by default as `backups/home-maintenance.json`, through GitHub's
  contents API. Every backup is a commit, so the repository history keeps the
  older versions. Restore from GitHub pulls it back, on this phone or a new one.
  Setup: make a private repo (not this one, which is public), then a
  fine-grained personal access token limited to that repo with
  *Contents: Read and write*. The app refuses public repositories. The token is
  kept in the phone's storage only and is never written into a backup.

## How it works

| Part | Where |
|---|---|
| App shell | `index.html`, `app.css`, `app.js` |
| Scheduling rules (no DOM) | `logic.js` |
| Tests for the rules | `node tests/logic.test.js` |
| Offline caching | `sw.js` |

Plain JavaScript, no build step and no backend, the same approach as
Field Photo. Data is one JSON document in `localStorage` (`hm:data`). Every
record has an `id` (UUID) and `createdAt`/`updatedAt`, so sync can be added
later without changing the model.

When you change an app file, bump `SHELL_VERSION` in `sw.js` and `APP_VERSION`
in `app.js` so installed phones pick up the new version.

## Hosting

GitHub Pages from the `main` branch root: Settings › Pages › Deploy from a
branch › `main` / `(root)`.
