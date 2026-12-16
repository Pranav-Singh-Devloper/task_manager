# Decisions

Format: date · decision · why · how to undo it.

## 2026-11-14

- **Spec reworded.** The two lines in SPEC.md that named the builder now say "the builder". Why: no tool names anywhere in the repo. Undo: edit lines 3 and 20.
- **Server compiles to CommonJS** (`tsconfig.server.json`, NodeNext, no `"type": "module"`). Why: code in `shared/` is imported by both the Next.js bundler and the server, and extensionless imports keep both happy. Undo: switch to ESM and add `.js` extensions.
- **Tailwind CSS v3**, not v4. Why: the design tokens map cleanly onto the stable v3 config. Undo: migrate with the official upgrade tool.
- **Noto Sans is self-hosted** through `@fontsource-variable/noto-sans` instead of `next/font/google`. Why: builds need no network, the font ships with the app, and it includes Devanagari for the Hindi UI. Undo: swap to `next/font`.
- **Dependencies** (all are in SPEC §4.1 unless noted): `next`, `react`, `express`, `next-intl`, `pino` (+`pino-pretty` for dev), `helmet`, `express-rate-limit` (used from M1/M7), `jose` (session cookie, M1), `zod`, `date-fns`, `date-fns-tz`, `ulid`, `node-cron` (jobs, M5), `dotenv` (load `.env`; not in §4.1, 1 line of code instead of hand parsing), `@radix-ui/react-dialog|radio-group|toast` (accessible primitives for the kit), `clsx` (class names), `@fontsource-variable/noto-sans`. Dev: `typescript`, `tsx`, `tailwindcss`, `postcss`, `autoprefixer`, `eslint`, `prettier`, `vitest`, `@playwright/test`, `@axe-core/playwright`.
- **`createDatabase` was built in M0**, not M1. Why: the mock Drive is pre-seeded with a real database layout so the whole UI can run without Google. M1's bootstrap adds discovery, Drive folders, migrations and state on top. Undo: none needed.
- **Live Google adapters batch their writes (to do in M1).** Creating about 21 tabs one call at a time could hit the 60 writes/minute quota. The interface is per-call; the live adapter should coalesce with `batchUpdate` and retry on 429.
- **Fake login and Sign out are deferred to M1.** Why: a Sign out button that does nothing breaks Rule Zero. The shell shows a demo user name until auth exists.
- **`/meetings/new` is a plain placeholder page** in M0 because the spec puts "+ New meeting" in the shell. It is replaced in M3.
- **Strict CSP with per-request nonce is deferred to M7.** M0 uses helmet defaults without CSP. Why: Next dev needs inline scripts and the nonce plumbing belongs with the hardening pass.
- **`/design` page** shows every UI kit component for size, contrast and keyboard checks. It is available in development and mock mode and returns 404 in live production.
- **Undo notices use Radix Toast** (10 s minimum, paused on hover and focus). Radix announces each notice through its own polite `role="status"` live region, so no extra role is added.
- **Demo data dates are relative to today**, in the configured timezone, so there are always upcoming and past meetings.

## 2026-11-14 (Google Cloud setup)

- **Google Cloud project "Meetings Manager" created** with the Sheets, Drive, Calendar and Gmail APIs enabled. Gmail is enabled now so the Phase 2 digest needs no further setup.
- **OAuth consent screen:** External, scopes `openid`, `userinfo.email`, `userinfo.profile`, `drive.file` and `calendar.events`. `gmail.send` is not added yet; it is requested later through incremental consent (SPEC §5.2).
- **OAuth client:** Web application with one redirect URI, `http://localhost:3000/api/auth/google/callback`. The client ID and secret live only in the git-ignored `.env`. The secret cannot be viewed again in the console; if lost, create a new one in Google Auth Platform, then Clients. Undo: delete the client in the console.
- **`GOOGLE_MODE` stays `mock` in `.env`** until the live adapters exist (M1).
- **The app is in Testing mode, not yet published.** Why: Google requires a homepage URL and a privacy policy URL before an external app can be published, and there is no production domain yet. While in Testing, the owner's refresh token expires after 7 days (SPEC §5.1). Only the owner's Google account is listed as a test user. To finish: deploy, add the production redirect URI to the client, fill in Branding with the homepage and privacy policy links, then click Publish app on the Audience page.

## 2026-11-14 (M1)

- **`proxy.ts` instead of `middleware.ts`.** Next 16 renamed the route guard file. It does what SPEC §5.3 describes: sends signed-out visitors to /login and keeps the 30-day session sliding. Undo: rename back on an older Next.
- **Sign-in rate limit covers only starting a sign-in and the callback** (30 a minute). The shell calls `/api/auth/me` on every page load, and limiting it tightly locked people out during testing. Undo: widen or narrow the two limits in `routes/auth.ts`.
- **Mock sign-in is `GET /api/auth/google?as=email`.** Why: the allow-list, wrong-account and not-set-up paths can be tested without Google. It exists only when `GOOGLE_MODE=mock`.
- **Batched Sheets calls** (`addTabs`, `writeBlocks`, `formatTabs`) are in the interface. Creating the whole database takes 4 calls instead of about 65, which settles the quota worry noted earlier.
- **Calendar payload builder, insert-or-restore, upload allow-list and safe names were written in M1**, not M5, because the working slice needs them. M5 adds category colours, the retry job and the sync chips.
- **Config row parsing and "skip and report" were written in M1** for `/api/meta`. M2 adds the deeper checks (formulas, duplicate keys across tabs) and the Zod generation.
- **Uploads use the Google client's streamed multipart upload**, not a resumable session. Why: it streams without holding the file in memory and the limit is 50 MB. Undo: switch `LiveDrive.uploadFile` to a resumable upload if large files fail.
- **`/spike` is a temporary page** for the working slice. It is not in the menu and is removed when the real meeting form lands in M3.
- **A user who unticks Calendar or Drive on Google's permission screen** gets a plain message asking them to sign in again with both ticked, and nothing is saved.
- **The live Google adapters are covered by tests of their pure parts** (retries, error mapping, A1 quoting, format requests, Drive queries) and by the mock adapters sharing the same interfaces. They have not yet been run against real Google. See the open items below.

## 2026-11-14 (M3)

- **"Not decided yet" is stored in a new `awaiting_next` system column.** It is TRUE only for a done meeting in a category that has a case key and whose next date is not decided; it is cleared when a next meeting is scheduled. For other categories "Not decided yet" counts as No (§7.6). An existing database gets the extra column appended to each category tab the first time it is loaded, and it is visible in the Sheet (new tabs hide their system columns when they are created).
- **Adding files is not in the form or on the meeting page yet.** The spec lists it, but file upload is M5, and Rule Zero says nothing unbuilt is shown. Files, Add file and the Calendar status line arrive with M5.
- **After saving, the notice says "Meeting saved."**, not "...and added to your Google Calendar". Calendar sync is M5; the message changes then.
- **Returning after a reschedule goes to an explicit place, not the browser's back.** It is the meeting by default, or any in-app path passed as `?return=`, which the dashboard will use in M4. Going "back" in the browser could leave the app when the page was opened directly.
- **The done page has no default answer.** The person must choose Yes, No or Not decided yet. It costs one tap but prevents closing a case without ever deciding about the next date. Undo: set a default in `done-screen.tsx`.
- **"Same time next week" keeps the weekday of the original meeting and is always in the future**: one week after the original, or the next such weekday if that has passed. "Same time tomorrow" is tomorrow. Both only fill in the fields; nothing is saved until Save.
- **A second next meeting asks first**, with Open existing and Create another anyway. A Replace button was left out: it would delete a meeting, which is a bigger step than the page should hide behind one tap.
- **Reminders are stored blank when the person leaves the default ticks**, so changing the default in Settings changes every meeting that uses it (§6.5). Only a different choice is saved on the meeting.
- **Dropdown learning counts a value each time it is used or changed**, not on unrelated edits. A different spelling of an existing value reuses it. The 36 states and other fixed lists never learn.
- **Cancel on a form keeps the draft.** An accidental tap on Cancel should not cost typing; the draft is offered back (Restore or Discard) the next time.
- **New categories can be added by anyone signed in**, from the picker. The category gets the core columns, the first workspace as its default, and a tab named after it (with a number added if the name is taken).
- **Sidebar "+ New meeting" button** has less side padding than other large buttons so the label stays on one line in 240 px.
- **TanStack Query** is used for screen data with a 30 second stale time (SPEC §4.1), so moving between screens is quick and a change refreshes what is on screen.
- **Until the Trash page exists (M6), a deleted meeting can only be brought back with Undo (10 minutes) or its direct link.** The delete confirmation says "You can bring it back from Trash" as the spec requires, which becomes fully true in M6.
- **The first-time-user test is automated as a timed run** (create, reschedule, mark done with a next date, under 90 seconds). The real test with a person who has never seen the app is still for the maintainer to run.

## 2026-11-14 (M2)

- **One guarded path changes a meeting row.** It takes the tab's lock, re-reads the live row, checks the id cell is where the cache says (re-indexing the tab if the owner sorted the Sheet), checks the rev, validates, writes, updates the cache, then logs. Reading the live row also means a stale cache can never overwrite a newer Sheet edit.
- **Undo is an inverse change, with in-memory tokens.** Tokens last 10 minutes and work once, and they are lost if the server restarts. Why: the change itself is already saved, so nothing is lost; only the Undo button goes away. Undo of a create moves the meeting to Trash, as the spec says.
- **Logging is best effort.** The change is already saved when it is logged, so a Sheets hiccup in `_audit` is counted (for System health) and not turned into a failed save.
- **A Sheet edit to a date or time is noticed only after the first load in a running server.** The app cannot know what a date was before it first looked. A date edited while the server was off is simply read as the truth. Undo: none needed.
- **Hand-typed rows are adopted; copied rows get a fresh id.** A row with no id and a readable date becomes a meeting. A row that repeats another row's id (copy and paste) gets a new id. A row with no readable date is left alone and listed as "needs attention".
- **Calculated columns are not stored.** The Sheet shows them blank, with a note on the header. They are worked out on read, and can only use stored columns, never each other, so a loop is impossible.
- **Blank and missing mean the same thing in validation.** Every active field is passed to Zod explicitly (null when absent), because Zod 4 treats a missing key as invalid when the field has a transform.
- **`calendar_sync` is set to `pending` when a change touches the Calendar event** (time, topic, link, reminders, details, status, or a title field), and left for M5 to act on. M2 never talks to Calendar.
- **`GET /meetings` is basic** (scope, category, workspace, status). Search, filters, sorting and paging arrive with the dashboard in M4.
- **A Google outage is a 503 saying "Your changes are still here"**, and a dead sign-in is a 401 `needs_sign_in`. Both are mapped in one place in `app.ts`.
- **`/api/meta` reports `problems` (skipped config rows) and `attention` (unreadable cells)** so System health in M6 can show them without new plumbing.
- **Learning dropdowns (§9 rule 18) move to M3**, where the form's "Add xyz" row exists. Clash detection stays in Phase 2.
- **Settings changes reload the cache** instead of patching it, because they are rare and a reload is always correct.

## 2026-11-14 ([Verify] results from a real Google account)

Run against the owner's own Google account in live mode. Test data (a calendar event, a file and two Sheet rows) was removed afterwards.

- **Sheets read and write work with `drive.file` alone.** The app created the spreadsheet, 21 tabs and the seed config, and read them back. The broader `spreadsheets` scope is not needed and is not requested.
- **Text that looks like a formula stays text.** `=1+1`, `+SUM(1)`, `@x` and `-5` were written with RAW input and read back unchanged.
- **Calendar event with a custom id works.** The id `mm` + 32 hex characters was accepted.
- **Reusing an id gives 409**, both while the event exists and after it has been deleted.
- **After a delete, `events.get` still returns the event with `status: cancelled`.** Restoring works with `events.update` and `status: confirmed`: the same event came back confirmed and no second event was made. This is the path `upsertEvent` uses.
- **`files.copy` does NOT keep `appProperties`.** The copy came back with none. Setting `role: backup` explicitly on every copy (which `copyFile` does) is therefore required. With a backup present, the database search still found exactly one database.
- **A restart needs no new sign-in.** A separate process with only the state file used the saved token. A full server restart left the browser signed in and `/api/meta` returned the real 11 categories and 155 fields.
- **A lost state file recovers.** With the file removed, the dashboard showed "Please sign in with Google again." After signing in, the app found the same spreadsheet. There was still exactly one database in Drive.
- **First sign-in and re-sign-in behave as designed.** First time: account chooser, then the "unverified app" screen, then a permission screen where Google lets the person tick Drive and Calendar separately (both start unticked), then back to the app. After the token was lost, the app asked for consent again and Google answered "already has some access".
- **The working slice works in real Google.** One meeting made a Sheet row (dates stored as text so they sort), a Calendar event with reminders at 1 day and 1 hour, a link back to the app in the event, and a PDF in `Meetings Manager / Others / 2027 /` with its link in the row and in `_files`. Saving the same meeting again returned "existing" on the same row.

### Still open

- **Popup reminders arriving on a phone** cannot be checked from a computer. The event was confirmed to hold reminders at 1440 and 60 minutes. The owner should create a real meeting a couple of days ahead and see that the phone notifies.
- **Publishing the app** (see the Google Cloud setup entry above).

## 2026-11-14 (M4: Dashboard)

- **Filters, sort, tab and view live in the URL.** A filtered list can be bookmarked or sent to someone. Table or Calendar, the columns chosen, and Upcoming or Past are also remembered per device.
- **Search and filters run on the server's cached copy.** Search looks at every text field plus title, category, workspace and file names. Paging is 50 rows with "Show more".
- **One set of filter rules is shared** (`shared/filters.ts`) by the server and the filter builder, so the table, the calendar and the count always agree.
- **The calendar shows the same filtered set as the table.** Its visible window is intersected with the Dates control, so the two never disagree about what is in range.
- **The sticky header applies only from tablet width up.** On a phone at the largest text size it used 513 of 844 pixels, which left no room to read.
- **Other-month days are readable.** FullCalendar fades them below the contrast we require, so they are drawn at full strength. Day cells lose FullCalendar's `aria-labelledby`, which did not match the visible text. The "+n more" link gets a button role, because it opens a list.
- **Calendar and table library majors are pinned** (TanStack Table 8, FullCalendar 6). The newest majors installed by default changed the APIs we use.
- **Left for M5:** the Files column (nothing to show until uploads exist) and the "calendar not synced" attention line.
- **Not built yet:** a "Stop waiting for the next date" button on the meeting detail page. The server route exists (`POST /meetings/:id/dismiss-waiting`). It is added with the other detail-page actions.
- **No drag to reschedule in the calendar**, as the spec says. Rescheduling stays the three-tap page.

## 2026-11-14 (M5: Drive and Calendar)

- **Calendar follows every saved change, after the Sheet.** Every write goes through one place in the meeting service, which tells the calendar service the meeting id. The calendar service reads the meeting as it is now and makes the event match: put it on (or update it), or take it off when the meeting is cancelled or in the trash. It never replays the change, so a retry is always safe.
- **The reply waits up to 6 seconds for the calendar, then goes without it.** A normal save answers with the calendar result already in it ("added to your calendar"). A slow Google never holds a save longer than that; the meeting then shows as not on the calendar yet and the retry job catches it.
- **Only meetings marked `pending` are sent after a change.** A past meeting is created as `none` and stays off the calendar. Moving it into the future, or reopening it, marks it `pending` again.
- **Recording the calendar's answer does not count as a change.** It does not raise the meeting's version, so a form that is open stays valid, and it is not written to the change log. If the meeting changed while Google was being called, the answer is dropped and a newer sync is already queued.
- **The `files` cell is kept in step the same quiet way.** Adding or removing a file rewrites the cell (one link per line) without raising the version, and the calendar event is refreshed so its description lists the files.
- **`_files` is the source of truth.** A file is `pending` after upload, `attached` once the meeting is saved with its id in `file_ids`, and `removed` when taken away (the Drive file goes to the Drive trash, recoverable for 30 days). Upload failures that happen after Drive accepted the file but before the Sheet row was written trash the file again, so nothing is left that the app cannot find.
- **Uploads are streamed.** The browser sends one multipart request per file. The server reads the form fields, checks the type, and passes the stream straight to Drive. The size limit is the `max_upload_mb` setting, or `MAX_UPLOAD_MB` when it is blank. A file over the limit is cut off, trashed, and answered with "That file is too big".
- **A saved draft re-checks its files.** Restoring a draft asks the server which pending files still exist. Any that do not show "This file needs to be added again", and the form will not save until they are removed or added again.
- **Jobs.** Every 5 minutes the calendar is retried for meetings marked `pending` or `error`. Every hour pending files older than 24 hours are trashed. Each job records its last run in the state file, pauses while the sign-in is invalid, never overlaps itself and never throws.
- **Event colours are taken in category order, 1 to 11, then reused.** The category name is always in the title, so colour is never the only clue.
- **"Open in Calendar" opens that day in Google Calendar**, not the single event. The event link needs the calendar's address, which the app does not otherwise need.
- **Testing a calendar outage.** In mock mode, a meeting whose title contains `calendar-down-once` finds Calendar down the first time and fine on the next try. Nothing global is switched, so tests running side by side do not disturb each other. `MOCK_FAIL=calendar` still breaks it for everyone.
- **Not re-run on a real Google account in this phase.** The Drive and Calendar calls are the ones verified in M1, and the mock enforces the same id and reminder rules. A real run (upload a PDF, cancel and restore) belongs to the final check with the owner.
- **Still to do:** a "Trash" place to see removed files and meetings arrives with Admin in M6. Two-way calendar sync is Phase 2.

## 2026-11-14 (M6: Admin)

- **Admin is six tabs, one level**, each its own address (`/admin/tables`, `/columns`, `/trash`, `/log`, `/backups`, `/health`). On a phone it says "Admin works best on a computer" with a Continue anyway button.
- **A cell edited in the grid goes through the meeting service**, the same as the forms: version check, validation, change log (marked "admin"), calendar and reschedule history. Config and log tables are read-only, and `_system` is never listed.
- **"Add row" opens the normal new-meeting form for that category.** A blank grid row would skip the required-field rules, so it is not offered.
- **A new column is only a row in `_fields`.** On reload the Sheet header gets the column added, and the form, table, filters and search read the same config. Its key comes from its name and never changes.
- **Hide keeps the data; "Remove for good" does not.** Removing needs the column's name typed and takes a backup first. It deletes the definition and clears the column's cells and header. A category can only be removed when it has no meetings, with the same typed name and backup. Its Sheet tab is left in place, because removing a tab is the one step that cannot be taken back.
- **Type changes follow §9 rule 13.** Text, long text and choose-one can change into each other, and a number can become text. Anything else is blocked with a plain reason. Changing to choose-one is blocked while existing answers are missing from the list, and the screen says how many.
- **Columns every meeting needs cannot be hidden, retyped or made optional.** They can be renamed and shown in the table.
- **Delete forever** needs the word DELETE, works only from the Trash, removes the Sheet row, moves the Drive files to the Drive trash and keeps a `purge` entry in the log.
- **Backups** are full copies tagged `role: backup` (set explicitly, since copying drops the tag). "Use this backup" backs up the current data first, swaps the two tags, and points the app at the chosen copy. The last 30 are kept.
- **Excel and CSV exports keep text that starts with = + - or @ as text.** Excel export uses ExcelJS 4.4.
- **AG Grid 33 is pinned.** axe reports one rule (`aria-required-children`) on the grid's own header wrapper. It is skipped for the grid in the tests only; every other rule is still checked there.
- **Tests that start a server now bind to 127.0.0.1.** Another program on this computer was sometimes answering on the same port number, which made sign-in fail at random.
- **Not built:** Tasks tab editing and the P2 live form preview (Phase 2).

## 2026-11-14 (M7: Hardening and release)

- **Settings page built here.** It had been a placeholder since M0. It has text size and contrast (the same switches as the top bar, remembered on the device), time zone, 12 or 24-hour time, week start, usual meeting length, default reminders, which calendar, the Google Calendar daily-email instructions, home-screen instructions and Sign out. It only changes what the server accepts; each setting has a plain error message.
- **Strict content security policy with a per-request nonce**, set in `proxy.ts`. Scripts run only with the nonce (plus `strict-dynamic`), never `unsafe-inline`. Styles allow inline because the calendar and the grid add their own style tags. `eval` is allowed in development only (React's dev mode needs it). Framing is refused. A browser test visits the main screens and fails on any blocked resource.
- **Rate limits:** sign-in routes (30 per window), upload route (120 per 10 minutes). Tests that start servers use a fresh limiter each time.
- **Database missing (§11).** A 404 on the spreadsheet becomes `database_missing`. Any screen then shows a full page in plain words with Try again, Use my newest backup, and Set up a new database. None of these touches what is left in Google.
- **Friendly error pages** for a page that fails to draw, a page that does not exist, and a last-resort page that does not depend on anything else loading.
- **Installable app.** A manifest, icons (made from one SVG by `scripts/make-icons.mjs`, including a maskable one), and a small service worker that keeps built files and shows an "You're offline" page when a page cannot load. Pages and data are never cached, so nobody sees stale meetings. The service worker is registered in production only.
- **Accessibility checks added:** a 48 px check on every button and button-like link on the main screens (phone and desktop), and a keyboard-only run that reaches "+ New meeting" with a visible focus at every stop and adds a meeting without a mouse. axe already ran on every screen at normal size and at A++ with high contrast.
- **CI** (`.github/workflows/ci.yml`): lint, strict type check, unit and integration tests, build, then the browser tests on both screen sizes.
- **Not run: Lighthouse.** The attempt to run it here was blocked by the tool permissions, so the score is not measured. It is on the maintainer's list in `docs/MAINTAINER.md`, with the real-phone and real-Google checks.

### MVP acceptance checklist (SPEC §15)

| Item                                                                                        | Status                                                                                                      |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| A first-time user creates a CCIE meeting on a phone in under 90 seconds                     | Automated run passes (M3). A real first-time person has not tried it.                                       |
| Event on Google Calendar with reminders; moving the meeting moves the event                 | Proven on the mock and on real Google for the first slice (M1). The full flow is not re-run on real Google. |
| Reschedule in 3 taps or fewer, history shows old and new times                              | Passes                                                                                                      |
| Marking done with a next date in under 30 seconds, next meeting on the calendar             | Passes on the mock                                                                                          |
| Upcoming ascending, Past separate, table and calendar on phone and desktop                  | Passes                                                                                                      |
| Search finds any category field; filters and sort on any column                             | Passes                                                                                                      |
| PDF attached during entry is in Drive, link in Sheet and dashboard                          | Passes on the mock. Needs one real run.                                                                     |
| Admin: raw tables, inline editing, add/hide/reorder columns, Required, options, no redeploy | Passes                                                                                                      |
| Delete is undoable, Trash restores, backup before any permanent removal                     | Passes                                                                                                      |
| A++ and High contrast on every screen; axe reports no serious problems                      | Passes                                                                                                      |
| Losing the network mid-save loses no input, and trying again makes no duplicate             | Passes (the reply is lost after the server has saved, then Try again)                                       |
| Restarting the server does not sign anyone out or stop the jobs                             | Passes (M1 restart tests, jobs start with the server).                                                      |
| A row typed by hand into the Sheet shows up in the app and on the calendar                  | Passes on the mock (M2 adoption, M5 calendar).                                                              |

### Hosting

The app is built to run as **one always-on Node process with a persistent disk** (SPEC §4.2, §14). That does not fit Vercel's serverless model, where the custom Express server cannot run, the sign-in file is not kept, the background jobs do not run, and the in-memory cache and undo links are lost between requests. See the README's deployment checklist for hosts that fit.

## Design refresh: warm white look with animations (requested by the owner, 2026-11-16)

The owner asked for a light, warm white look with animated text, backgrounds and hover effects from React Bits. This changes one rule in SPEC §3: "No animation beyond 150 ms fades" and the deep blue accent. Everything else in Rule Zero stays: the same layout, labelled buttons, tap sizes, text sizes and plain words.

- **Colours.** Warm white page (`#fbf7f1`), cream cards, near-black warm text (15:1), muted text 8.5:1, and one deep terracotta accent (`#8f3812`, 7.2:1 on the page; white on it 7.7:1). Form borders stay at 4.5:1 or more. Headings use Fraunces (a warm serif); body text stays Noto Sans. High contrast still switches to pure black on white with 3 px borders, and also removes every shadow, glow and gradient.
- **React Bits pieces** (copied into `components/bits/` from the registry, kept as published; the app only uses them through the small wrappers in `components/motion/`):
  - _Grainient_: a slowly drifting, grainy warm gradient behind the dashboard greeting and the sign-in page. Text on it stays above 11:1.
  - _SplitText_: each page heading's words rise into place once. The heading keeps its full text as its name for screen readers.
  - _BlurText_: the line under the greeting and the sign-in introduction come into focus word by word.
  - _ShinyText_: a slow warm sheen over the app's name in the sidebar.
  - _SpotlightCard_: a soft warm light follows the pointer over the "Next meeting" card.
  - _GlareHover_: a light streak across "+ New meeting" and "Sign in with Google" on hover.
  - _ClickSpark_: a small burst of warm sparks where you click or tap.
  - _FadeContent_: each new page fades in when you move between pages. The first page of a visit is shown at once, so the screen is never blank while the app starts.
- **Hover effects** are plain CSS: buttons and choice chips lift by 1 px with a warm shadow.
- **Animations can always be turned off.** Settings has an **Animations On/Off** switch (remembered on the device, like text size). Animations are also off when the device asks for reduced motion and when High contrast is on. When off, every effect shows its plain, still version.
- **Tests.** The flow tests run with reduced motion so nothing is checked half-way through an animation. `tests/e2e/motion.spec.ts` turns animations on and checks the pages, heading names, axe and the Animations switch.
- **Adding more React Bits pieces.** `components.json` lists the `@react-bits` registry, so the shadcn CLI or MCP server can fetch them. Copy the TS + Tailwind version into `components/bits/`, add the same three-line note at the top, and use it through a wrapper in `components/motion/` that checks `useMotion()`.

## Smaller text sizes, next three meetings, a tighter dashboard and a new name (requested by the owner, 2026-11-17)

- **Name: Personal Manager.** The app's name on screen, in the browser tab, on the home-screen icon and on the About and Privacy pages is now "Personal Manager". The Google Drive spreadsheet ("Meetings Manager — Database") and folder ("Meetings Manager") keep their names, because the server finds them by name; renaming them in code would make it create new, empty ones. The Privacy page still names those two files as they are.
- **Text size: A−− and A− added.** The top bar now has five sizes, A−− / A− / A / A+ / A++ (80%, 90%, 100%, 125%, 150%), up from three in SPEC §3. Tap targets never drop below 48 px: `min-h-tap` is now `max(48px, 3rem)`, since 3rem at 80% would be 43 px.
- **The "Next meeting" card shows the next three.** `/api/meetings/summary` adds `upcoming` (the next three open meetings, soonest first); `next` stays as the first of them. Each meeting is one compact row with its time, title, kind and Open (plus Join when there is a link). Only the soonest meeting's Open is the filled button, so the screen still has one main action.
- **Less scrolling on the dashboard.** The greeting is smaller and sits beside the next meetings on a wide screen. Search and the three lists share one row on a computer (two lists per row on a phone). The workspace choice has its label beside it. "Sorted by" shares a row with "Choose columns", the attention notes sit side by side, and the gaps are smaller. On a phone the header is shorter: Menu, the name and Sign out share the first row, and the page name (already the page's heading) shows from tablet width up only.

## Trackers: Award Plan, Discussions, DPR, Track and Under Observation (requested by the owner, 2026-11-21)

The owner's sketch adds five lists beside Meetings, each with its own dashboard and an **Add** button in the sidebar, plus a home **Dashboard** over all of them.

- **One engine, not five apps.** Each tracker is a row in a new `_trackers` tab and a Sheet tab of its own. Its columns are rows in `_fields`, exactly like a meeting category's, so the Sheet layout, row parsing, hand-typed rows and learned dropdown values work the same way. The store keeps tracker rows apart from meetings (`snapshot.trackers`), so no meeting code ever sees them.
- **The dashboards come from column roles, not code.** A tracker's settings say which column is its name, its status (and which values mean finished), the date that matters, the column to group by, the numbers to add up, and (for Award Plan) the award date and the year's target. `shared/trackerKpis.ts` turns the rows into at most four tiles and one or two breakdowns, and the server and the browser use the same code. A tile that needs a column that has been removed is simply left out. Statuses with "hold" in them are open but never late.
- **The tiles, and why.** Award Plan: awarded this financial year in km and ₹ Cr against the target (how award targets are counted), bids due in 30 days, bid due date passed and not awarded, and the pipeline. Discussions: the next 7 days, pending, overdue, and who has the most open topics, with open topics grouped by person so they can all be raised together. DPR: late (past the scheduled completion, with the worst delay), due in 60 days, in progress / done / on hold, and km in progress, with a stage pipeline and late DPRs by consultant. Track: open, not moved in 15 days, moved in the last 7 days, finished this month, with events grouped by their current state. Under Observation: under watch, past the target date, due in 14 days, and not updated in 30 days. Every tile and breakdown line opens the list with that filter.
- **Track's states are the person's own.** Each event lists its own states in order, each with the date it was reached; the latest one with a date is where it is now. In the Sheet they are one cell, one state per line: `Sent to Member (2026-11-12)`. This is a new field type, `stages`.
- **The home page** shows the greeting and the next three meetings, one "Needs attention" line for every red tile across all the lists (and the meeting notes), and a card per tracker. **Meetings moved to `/meetings`**, with its own heading and Add button; its search, filters, table and calendar are unchanged.
- **Getting there for an existing database.** Migration 2 adds `_trackers` and the five trackers with their tabs and columns. It runs at the owner's sign-in and also the first time the server uses a database, so an older database gets the lists without waiting for a sign-in. It is safe to run twice and leaves alone any tab that already has the same name (using "DPR 2" instead).
- **Rows pasted straight into a tracker's tab become real rows.** That is also the simplest way to bring in an existing spreadsheet: paste the rows under the matching headers.
- **Sidebar.** Dashboard, Meetings and each tracker, each list with **Add** beside it as in the sketch, then Admin and Settings. The large "+ New meeting" button in the sidebar is replaced by Add beside Meetings; the phone keeps its floating button, which adds to whichever list is on screen. The sidebar is 272 px wide (was 240) so every list name fits without breaking a word.
- **Columns in Admin (2026-11-22).** Admin → Columns lists the trackers after the meeting categories ("DPR (list)"). Adding, renaming, hiding, reordering and deleting a tracker's columns works exactly as for a meeting category, with the same typed confirmation and backup. A tracker's name column cannot be hidden. Trackers can also have a "States with dates" column.
- **ADD++: new lists (2026-11-22).** "+ New list" at the end of the sidebar's lists asks for a name, what one row is called and a colour. A new list starts with Name, Status (Open / Done), Due date and Remarks, so its page works at once (open, past due, due in 7 days, finished), and then opens Admin → Columns for it. "Settings of …" there sets the name, colour, whether the list is shown, and which columns the page counts with (name, status and its finished values, the date that matters, group by, a number to add up, a stage pipeline). Each choice is checked: a due date must be a date column, and so on.
- **Lists on Google Calendar (2026-11-22).** A list's settings have "Put the date that matters on Google Calendar", on for Discussions and Award Plan (as the owner asked) and off for the others. Each open row with that date becomes an all-day event, "[Discussions] Topic (Member(T))", with a reminder at 9 AM the day before and a link back to the row. Finishing a row, moving it to the Trash or turning the setting off removes the event; restoring it puts it back. The Sheet is always saved first. A failed sync marks the row and is retried by the 5-minute calendar job, which also picks up rows pasted straight into the Sheet. Recording the result never changes the row's rev.
- **Topics to raise (2026-11-22).** A meeting's page lists the open topics from Discussions whose "Discussion with" appears in the meeting's title or kind, ignoring case ("Member(T)" matches "Meeting with Member(T)"), each linking to the topic.
- **Trash.** Admin → Trash also lists rows moved to the Trash from the other lists, each with Restore.
- **Meeting kinds that are now lists are hidden (requested by the owner, 2026-11-22).** "AT (Award Target)" is now the Award Plan list and "File Discussion" is now Discussions, so migration 4 hides both kinds: they are no longer offered for a new meeting or in the Meetings filter. Meetings already saved under them stay in the list, in search and in the Sheet, and Admin → Columns can show a kind again. Only the app's own starting kinds are hidden, never one someone made with the same short name.

## Text sizes: A is now the old A−−, with two smaller sizes (requested by the owner, 2026-11-22)

The owner asked for the previous smallest size to be the normal **A**, two smaller sizes below it, and no A+ or A++. The top bar now has **A−− / A− / A** at 10.8 / 12.6 / 14.4 px (60%, 70% and 80% of the original 18 px), with A the default. This replaces SPEC §3's "body text at least 18 px" and the A+ / A++ sizes, at the owner's request. A size saved on a device before the change (A+, A++ or the old A) falls back to the new A. Buttons and links stay at least 48 px at every size. The development badge of Next.js is turned off, because at the smaller sizes it covered the phone's sticky Save bar in local use and in the browser tests; the live site never showed it.

## Short names in lists, and headings retyped in the Sheet (requested by the owner, 2026-11-24)

Project and work names are often several lines long. A list can now choose a **short name** column (Admin → Columns → the list's settings). The list shows the short name first, in place of the full name, and the full name is seen only when a row is opened; a row with no short name shows its full name, cut to two lines. The calendar, the topics to raise and the Trash use the short name too. Lists still open with unfinished rows first, then by the date that matters (BDD for Award Plan).

The owner had retyped two headings in the Award Plan tab (`bdd` as "BDD", `ae_ie` as "AE_IE"). The app matched headings exactly, so it added new empty `bdd` and `ae_ie` columns and every bid due date looked empty. Headings are now matched ignoring capitals, spaces and punctuation, by the column's key or its name, and a retyped heading keeps its wording in the Sheet. A heading that is exactly the key still wins, so the two empty columns the app had added were removed by hand. The health check now also lists columns in list tabs that the app does not know.

## Editing from the list, and the owner's own order (requested by the owner, 2026-11-25)

Each row of a list has an **Edit** button. It opens a small form under the row with the columns the list shows (for Award Plan: BDD, Remarks, Mode, Length, Total Cost), so a date or a note is changed without leaving the list. Everything else is still on the row's own page.

**Arrange rows** lets the owner put rows in his own order: ↑ and ↓ on every row (phone and computer), and dragging a row on a computer. The order is kept in the list's settings (`order`, a list of row ids in the `_trackers` tab), so it is the same on every device and for everyone. Moves are saved together after a short pause so Google's write limit is not reached; "Done arranging" and leaving the page save at once. Rows added later come after the arranged ones, by date. While an order is set, a button "Sort by {date column} again" goes back to unfinished rows first, then by the date that matters.

## Hosting on Render's free plan (requested by the owner's son, 2026-11-30)

The Google Cloud VM went down, so the app moves to a Render free web service that runs the same image GitHub builds (ghcr.io). The data stays in Google Sheets. Render's disk is wiped on every restart and sleep, so the server's own state (the encrypted Google token and a few ids, formerly `state.json`) is kept in one row of a free Neon Postgres database when `DATABASE_URL` is set. It is read once and served from memory, and the jobs' last-run notes are not written, so the database can sleep between real changes and stays inside Neon's free compute hours. The background jobs also run 30 seconds after the server starts, because a sleeping service starts fresh on the next visit. After each new image, GitHub calls Render's deploy hook (the `RENDER_DEPLOY_HOOK` secret). The VM setup in `deploy/gcp` stays as it was, in case the app goes back there.

## Working offline, part 1: the app opens and everything stays readable (requested by the owner's son, 2026-11-30)

The owner's work must not stop when the server is down, the internet is gone, or Render is waking the server (about a minute after 15 idle minutes). The app is installed on his MacBook (Safari "Add to Dock" or a Chrome app; both keep their storage and are not cleared after 7 days the way websites are).

- **A copy of his data on the device.** `GET /api/offline/snapshot` returns everything the screens read (config, every meeting, every list's rows; not the Trash). The app keeps it in IndexedDB and refreshes it on start, every 10 minutes, and a few seconds after each saved change. It is wiped on sign-out, with the saved pages.
- **Reads answer from the copy when the server can't be reached.** `lib/api.ts` waits at most 5 seconds for a read when a copy exists, then answers it from the copy, using the same code as the server (`shared/listing.ts`, `shared/listQuery.ts`, `shared/trackerKpis.ts`). A test checks that every answer from the copy equals the server's. Render's "Application loading" page (503, HTML) counts as no answer. Until a health check succeeds, reads go straight to the copy; the check runs every 15 seconds and also wakes a sleeping server.
- **Pages open without the server.** The service worker saves one page per kind of screen (`/meetings/[id]`, `/trackers/[slug]/[id]`, …) and shows it after 4 seconds without an answer. The screens read the meeting or row id from the address bar (`components/route-screens.tsx`), not from the server, so one saved page opens any meeting or row, including ones never opened. After each refresh of the copy, the app asks the worker to save each kind of screen ahead of time. Next's `experimental.useOffline` was not used: it only holds a page change until the network returns.
- **A banner says so.** "Working offline", the time of the copy, a link to his Google Sheet (where the real data always is), and "Check again".

Files in Drive, the Trash, history and Admin need the server.

## Working offline, part 2: saving while the server can't be reached (requested by the owner's son, 2026-12-01)

These saves now work offline: a list row added, edited (its page or Edit in the list), moved to the Trash, or rows arranged; a meeting added, edited, cancelled or brought back, moved, or marked done with notes and a next date. A save that attaches new files still needs the server.

- **Made on the device first.** `lib/api.ts` recognises these saves (`lib/offline/changes.ts`). When the server is known to be unreachable, or a save gets no answer within 20 seconds, the change is checked with the server's own rules (`shared/validation.ts`), so a form with problems says so at once in the same words, then made on the device copy and returned in the server's shape. Screens need no changes. A test checks that what the device shows equals what the server then makes, for every kind of change.
- **Sent in order** (`lib/offline/outbox.ts`, kept in IndexedDB) when the server answers again, on reconnect, on start, or at once if it is reachable. One window sends at a time (Web Locks). A later change to the same row or meeting waits behind earlier ones and is sent with the revision the server gave the earlier one. Fresh copies from the server get the waiting changes made again, so they never vanish from the screen.
- **Never twice.** New rows and meetings already carry their permanent id, so the server makes them once. A change whose answer was lost is recognised: on a "changed elsewhere" answer, the server's version is read, and if it already holds the change, it is done.
- **Never over someone else's change without asking.** If the row or meeting was changed in the Sheet meanwhile, the change waits in a panel showing "Yours" and "In the Sheet" for each value, with **Keep mine** (sent over the newer version, only the values he changed) or **Keep the Sheet's**. A change the server refuses (e.g. the row was deleted) is shown with the server's reason and can be removed.
- **Signing out** with changes still waiting asks first, because sign-out removes everything of the account from the computer.

## Sorting lists without losing the owner's order, and units in headings (requested by the owner, 2026-12-01)

The owner arranged a list by hand, then pressed "Sort by BDD again", which deleted his order, and he had to arrange it all again. Sorting is now only a way of looking at the list (`shared/trackerSort.ts`): **Sort by** offers "My order (as arranged)", "Unfinished first, then BDD", the name, and every column that can be sorted, each either way in words that fit (Earliest/Latest first, Smallest/Largest first, A to Z/Z to A). On a computer a column heading sorts too. Blanks always go last. The choice is kept in the address and remembered for each list on that computer; it never changes the saved order, which stays one choice away. While arranging, **Undo last move** takes moves back one at a time.

Units (km, ₹ Cr) are now in the column heading, "Length (km)", and each cell shows the figure alone.

## Room for the tables (requested by the owner, 2026-12-02)

The owner wants as much of a table on the screen as possible. Three switches, each remembered on the device like the text size (a cookie the server reads, and a data attribute on `<html>` that the CSS follows, so the page never flashes):

- **Hide the menu** (« at the top of the left menu, computer only). The table then uses the whole width; the Menu button opens the menu over the page, as on a phone, with "Keep the menu open at the side" to bring it back.
- **Hide the numbers** on a list: the tiles, the target and the breakdowns fold into one line of small links beside the list's name. The breakdowns no longer sit in a column beside the table; when shown they are under the tiles.
- **Compact rows** on a list and on the meetings table: less space around each row, one line per name. Buttons and links stay at least 32 px tall.

Search, Sort by, Arrange rows, Compact rows and the count share one row. Lists and the meetings table are no longer held to 1,200 px wide. On a 1440 × 900 screen with all three on, the Award Plan table starts about 200 px from the top instead of 565.

## Column widths, whole names, dates from today, smoother arranging, the app's own dropdowns, and installing (requested by the owner, 2026-12-05)

- **Column widths.** In a list and in the meetings table, dragging the edge of a heading makes that column wider or narrower (`components/ui/column-widths.tsx`); the arrow keys do the same on a focused edge. Until a column is first resized the table sizes itself; from then on every column keeps its width (fixed table layout), remembered per table on the device. A double-click on an edge, or "Reset column widths", goes back to automatic.
- **Nothing cut short.** Names and notes in lists are shown whole, on as many lines as they need, instead of ending in "…".
- **Dates from today.** In a list, "earliest first" by a date (and the usual order's date) starts today: the days ahead first, then the days already gone, the most recent of them first (`fromToday` in `shared/trackerSort.ts`). "Latest first" stays the plain latest first.
- **Arranging.** Rows are dragged by a handle (⠿) with Motion's Reorder: the dragged row lifts with a shadow, the others glide out of its way, and on release it springs into its slot. The ↑ and ↓ buttons animate the same way, and sorting makes rows glide to their new places. With animations off (or reduced motion) the moves happen at once. Names stay links while arranging.
- **Dropdowns.** `components/ui/select.tsx` is now Radix Select in the app's look (rounded list, highlighted choice, a tick on the chosen one, a short drop-in), still a real listbox for the keyboard and screen readers. The props are the same, so no screen changed. Tests pick choices with `tests/e2e/choose.ts`.
- **Install.** "Install on this computer" in the menu and in Settings: Chrome or Edge install with one click (`beforeinstallprompt`); in Safari it shows the steps (File, Add to Dock), plus how to put an icon on the desktop. It hides once the app is opened as the installed app. The manifest has a stable `id` and the full name.

## The outage of 14–16 December, and what stops it happening again (2026-12-16)

**What happened.** On 14 Dec Google ended the owner's Google sign-in: the OAuth app was in Testing, where refresh tokens last 7 days. On 16 Dec he signed in again but left the Drive and Calendar boxes unticked on Google's consent screen. The app's check counted the old token's permissions too, so it saved a token that could not open the Sheet, and every request failed with Google's 403 "insufficient authentication scopes", shown as "couldn't reach Google". The offline copy was not used, because it only took over when the server could not be reached at all; here the server answered, with errors. The health check said "connected" throughout, because it only looked at the server.

**What changed.**

- _Sign-in._ A new token must carry Drive and Calendar itself (`scopesAfterSignIn`); a sign-in that leaves a box unticked is sent back with "tick every box". "Insufficient scopes" from Google marks the sign-in invalid, so the app asks for a new one with every permission. A new sign-in that can't open the Sheet does not replace one that could.
- _The OAuth app is In production_ (Google Auth Platform → Audience), so Google no longer ends the sign-in every 7 days. It is unverified: people see "Google hasn't verified this app" (Advanced → continue); up to 100 users.
- _A watcher._ `GET /api/health/deep` really reads the Sheet (a good answer is reused for 10 minutes, a bad one for 1) and answers 503 with the reason when it can't. `.github/workflows/watch.yml` calls it every 4 hours; a failure fails the run and GitHub emails the repository owner. A broken sign-in is found within hours, by us.
- _Offline whenever the data can't be had_, not only when the server is unreachable: when the server answers "sign in with Google again", "couldn't reach Google", or any server failure (5xx), reads come from the copy on the device and changes wait on it, with a banner that says which. Waiting changes are tried again every minute and sent at the first good answer. A change the server keeps failing on (500 five times) is set aside with the server's words, so it can't hold up the others.
- _The whole app is saved on the device._ The build lists every built file (`scripts/precache-list.mjs` → `public/precache.json`); the service worker saves them all after each update, so screens never opened (the calendar view, Admin) open offline too. The app asks the browser to keep its storage (`navigator.storage.persist`).
- _Never a blank page._ The home page says when it can't load and offers Try again; only the owner is offered "Sign in" (another person's sign-in can't reconnect his Google account).

## More ways the app keeps working (2026-12-17)

- **Deploys wait for the tests.** The image is built and Render is told to deploy only after CI passes on main (on 5 and 16 December an image went live while CI was failing). The workflow then waits until `/api/health` shows the new commit (`build`) and the deep check passes; if either fails, the run fails and GitHub emails the owner of the repository. Render keeps the old version serving until `/api/health` answers on the new one. Images are also tagged with their commit, so an older one can be put back. For an urgent fix, run "Publish image" by hand, which skips the wait.
- **Google calls have a time limit** (45 s; 10 min for Drive, which carries uploads). A read that hits a network failure or the time limit is tried twice more; a write is not, because Google may already have done it (an append would be doubled).
- **The last copy of the Sheet is served during a short Google outage** (no network, rate limit, 5xx), for up to six hours, and a fresh read is tried once a minute. Saves still go to Google, so nothing is written over a stale copy. A sign-in problem is never hidden this way.
- **The database (Neon) is retried** when the connection fails (it was asleep or dropped the connection), with a 15 s connect limit. A wrong query is not retried.
- **A daily backup**: the hourly job copies the database into the backups folder when the newest backup is a day old and the Sheet changed since. The last 30 backups are kept, so about a month back can be restored from Admin, Backups.
- **The deep check reads the whole Sheet**, not just its tabs, so a Sheet the app can no longer understand is reported too.
- **A stray failure no longer stops the server**; a real crash is logged before the host restarts it.
- **Not done: keeping the free Render service awake.** The workspace's four services share 750 free hours a month (167 used by 17 December); keeping this one awake in the daytime would use about 500 more and could get every service suspended until the month ends. The offline copy already covers the wait while it wakes.
