# Guest ID, signature and the monthly police report

Task names are GitHub issues: A1 is #101, A2 is #102, A3 is #103, B1 is #104, B2 is #105, C1 is #106, D1 is #107, D2 is #108, E1 is #109 (G1 is B1, G2 is B2, G3 is C1, G4 is D1, G5 is D2, G6 is E1). They are listed as Phase 7 in `docs/task-flow.md`. It also holds the fix for how often the front desk downloads its data (phase A).

## What we are building

- In the booking form: pick ID photos (up to 2, images only, with a preview), enter the **ID type and number**, and optionally draw a **signature**.
- A **monthly police report**: pick a month, get an `.xlsx` with one row per booking: room, dates, guest details, ID pictures and the signature.
- A cheaper way for the front desk to keep its data fresh.

## Decisions made

| Question | Decision |
| --- | --- |
| ID type | Aadhaar, Driving licence, Passport, Others (the person types the name of the ID) |
| ID rule | The main guest must have an ID type, an ID number and 1 or 2 photos before a booking saves |
| Other guests | Their ID details are optional |
| Aadhaar number | The full number is stored (the owner's decision). Encrypted, masked on screen, audited. See "Care with Aadhaar" below |
| Older bookings | Shown with an "ID missing" mark. Not blocked |
| Signature | On the screen while booking, optional, one per booking (the main guest) |
| Report rows | One per booking |
| Photo copies | Stored: about 2400 px WebP, 400 to 800 KB. In the report: 480 px, about 25 to 35 KB |
| Report size | A month of 200 bookings is about 12 to 16 MB. A file that would pass about 20 MB is split into parts |

## Still to confirm (defaults in brackets)

1. The police station's sample format, so the columns match (the columns below).
2. File type: `.xlsx` with pictures inside (default), or `.xlsx` plus a zip of pictures.
3. Which stays count in a month (any stay with a night in the month).
4. Who may download it (the owner, and managers who have the "view saved ID photos" permission).

## Care with Aadhaar

The full Aadhaar number is stored because the owner decided so. The rules for private businesses holding it are strict, and the owner answers for compliance. The app does what it can: the number is encrypted before it reaches the database (the same kind of key as the ID photos, kept apart from the database), lists show only the last 4 digits, the full number is shown only to people with the ID permission, every view and every report is in the audit log, and the retention rule (task G6) deletes it with the photos.

## Phase A: Fewer snapshot downloads

Today an open tab downloads the whole snapshot (`/api/offline/snapshot`, about a dozen queries) about twice a minute and each time the tab regains focus, even when nothing changed. It also fetches `/desk` each time, which only matters when offline mode is on.

- **A1. Refresh only when useful.** Download the snapshot after changes were sent (to pick up other people's work), at most once every 5 minutes otherwise, and when the person returns to the tab after being away for more than 5 minutes. The Refresh button on Rooms stays.
- **A2. Skip the extra `/desk` request** while offline mode is off.
- **A3. A cheap "has anything changed since?" check.** Each hotel gets a data version that goes up whenever any synced table changes (kept by database triggers, in a new migration). The device sends the version it has. The server answers "unchanged" from one small read, or "changed" and the full snapshot is built. Tests count the queries of the check, and that it notices a change in every synced table, including a deletion.

Done when: an idle open tab makes no snapshot request for 5 minutes, a change made on another device is picked up within one check, and the check costs one query.

## Phase B: ID photos

- **G1. Photos in the booking form.**
  - Pick several files at once, images only (JPEG, PNG, WebP). The first 2 are kept, and the rest are said to be left out.
  - Each shows a preview and a Remove button, with its saved size.
  - Compressed on selection to WebP (about 2400 px, quality 90). The server checks again and stores the same size, stripped of location data.
  - Done when: a third photo is refused with a message, a non-image is refused, and photos taken offline still wait and send later.
- **G2. ID type and number.**
  - New columns on the guest: type, the name for Others, and the number (encrypted), plus the last 4 characters for lists and search.
  - Checks: Aadhaar 12 digits, passport 6 to 12 letters and digits, licence 8 to 20 letters and digits, Others any letters and digits with the ID's name required.
  - A foreign guest's passport number from the Form C fields is the same number: it is asked once.
  - The booking form refuses to save without the main guest's type, number and at least one photo, and says which is missing.
  - The full number needs the ID permission to see, and each view is audited.
  - Done when: each rule above has a test, lists show only the last 4 characters, and an older booking without an ID shows "ID missing" and still opens.

## Phase C: Signature

- **G3. Signature pad.** A drawing box on the booking form (finger or stylus) with Clear and Redo. Saved as a small PNG (5 to 15 KB), encrypted, in the same private storage as ID photos, with the time and the guest's consent. It works offline like photos (kept on the device until the next sync). It is optional, and a booking saves without it.
  - A new table for it, with a hotel id, row-level security and an isolation test, as the project rules require.
  - Done when: a booking saves with and without a signature, a signature of one hotel cannot be read from another, and it is erased with the ID photos under the retention rule.

## Phase D: The monthly police report

- **G4. Report.**
  - A "Police report" page (Reports area): pick a month on the calendar, press Download.
  - One row per booking that has a night in the month. Columns: booking number, room(s), check-in, check-out, nights, main guest name, phone, address, nationality, ID type, ID number, the other guests' names, the ID pictures (1 or 2), signature ("Not signed" when there is none).
  - If the police want the other guests' IDs too, picture columns are added for each guest, up to 4, and "+N more in the app" after that.
  - Pictures are made 480 px for the file. Their copies are fetched from storage a few at a time, never one database query per booking (all the guests, photos and signatures are read with one query each).
  - A file that would pass about 20 MB is made in parts ("Part 1 of 2").
  - Needs the "view saved ID photos" permission. Every report is in the audit log. Nothing is cached or kept on the server after the download. Rate limited per person.
  - Done when: a month of 200 test bookings builds under 60 seconds and under 20 MB a part, a booking with no photos or signature still has its row, a hotel's report never contains another hotel's guests, and a person without the permission gets nothing.
- **G5. Check the report on the real data** with the police station's sample, and adjust the columns.

## Phase E: Keeping and deleting

- **G6. Retention.** The ID photo retention period (#33) is still undecided, and automatic deletion is off. It must be decided, and be longer than the time between reports. Photos, ID numbers and signatures go together. The app owner sees a warning while deletion is off, and a warning before anything not yet in a report is erased.

## Order and size

A1 and A2 are small and can go first, then A3. B (G1, G2) next, then C, then D. G6 must be decided before launch.

| Phase | Size |
| --- | --- |
| A Snapshot | small to medium |
| B ID photos and fields | medium |
| C Signature | medium |
| D Report | medium to large |
| E Retention | small, needs a decision |

## Rules from the project that apply

No query inside a loop over rows (one `findMany` per kind); a test that counts queries for each new list or batch; every new hotel table gets a hotel id, a row-level security policy and an isolation test; migrations that were applied are never edited (new ones, each with its undo); no real guest data in the repository.
