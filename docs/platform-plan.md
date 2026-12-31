# Platform plan: Drizzle and one schema per hotel

This turns the plan "Drizzle and one schema per hotel" (updated 30 December 2026) into tasks for this repository. The tasks are Phase 8 in [task-flow.md](task-flow.md); the acceptance criteria of each are in its GitHub issue. S-numbers are the plan's own names.

## The design

- The **`hms` schema** keeps the platform: hotels, users, members, sessions, plans, subscriptions, invoices, permissions, settings and `hotel_storage`, plus the shared records (the audit log, devices, the data version and the bill series counter). That is 24 tables, one login, one super admin and one list of hotels.
- **Each hotel gets its own schema**, `h_<hotel id>`, with 16 tables: room types, rooms, room deductions, room status, bookings, booking nights, guests, booking guests, ID photos, booking signatures, payments, bills, credit notes, expense categories, expenses and sync changes.
- A request finds the hotel in `hms`, then opens a transaction with that hotel's schema as the search path, set with `set_config(..., true)` so that it ends with the transaction (the transaction pooler shares connections). The schema name is made from the hotel's id, never from anything typed.
- Three walls keep hotels apart: the search path, row-level security on `hotel_id`, and a rule in each schema that `hotel_id` is that hotel's id.
- **Drizzle replaces Prisma**, because Prisma writes a fixed schema name into every query. Drizzle Kit writes the SQL; a small runner of our own (`npm run db:migrate`) applies it with a lock, a dry run, checksums, a record in `hms.schema_migrations` and an undo.
- Login, the database and ID photo storage stay on **Supabase**; the app stays on **Vercel**. There is no droplet.

## How a hotel gets its schema

1. The super admin adds a hotel as today.
2. The server saves the hotel as `provisioning` (hotel, owner, plan, permissions, audit entry).
3. `hms_provisioner`, a database login used only for this, creates `h_<id>` and applies the hotel migrations in one transaction, recording them in `hms.schema_migrations`.
4. The hotel becomes `active`. A failure leaves it `provisioning`, the super admin sees it with a Retry button, and a retry is safe.

The running app's own login, `hms_web`, can never create or change tables.

## Decisions

- **No hotel data exists** (the database was wiped on 1 January 2027; only the super admin is left), so no data is moved. The plan's "move existing hotels" step (S12) becomes "remove the hotel tables from `hms`", and there is no per-hotel switch between old tables and a schema.
- **Tests run in GitHub Actions** (a Supabase is started in the job). There is no local Supabase, and only `develop` and `main` are used (no work branches): each task is pushed to `develop` in small steps, its checks run there, and `main` follows only from a green `develop`.
- **Drizzle and the schema per hotel go ahead**, not deferred.
- **Backups are our own.** The nightly copies are the only backups of hotel data and are set up before any real hotel is added.
- **Fewer than 50 hotels are expected in the first year.** The load test (S17) uses 50 as the upper bound, so it leaves room.
- Open: which Supabase plan each project is on.

## Checked against the repository (1 January 2027)

| The plan says | The repository |
| --- | --- |
| 40 tables, 95 row-level security policies | The same |
| About 245 queries in 37 server files | 242 queries in 37 files |
| 40 migrations | 42 (`drop_guest_consent` and `signatures_version` came after the plan's commit) |
| `release` is 59 commits behind `main` | 82 commits behind, and it has its own `checks.yml`, `deploy.yml`, `release.yml`, `rollback.yml` and `photo-retention.yml` |
| `scripts/release.mjs` and `smoke-check.mjs` are on `develop` | They are, and they target Vercel |
| The backup script saves into a bucket in the same project | It does (`db-backups`, kept 14 days) |
| The app opens up to 10 connections for each running copy | `max: 10` in `src/server/db.ts` |
| #19, #62, #64 and #65 are open on GitHub | All four are open. #64 and #65 are ticked in the task flow. |

## What the plan misses, and where it is handled

1. **The audit log is written in the same transaction as almost every hotel write.** With `recordAudit(db, …)` using the same `db` as the booking, room or payment, platform files (S5) and hotel files (S6) cannot be converted separately unless `recordAudit` works with both clients for a while. This is in S4 (#114).
2. **Version triggers.** Every table of a device's snapshot has triggers that raise `hms.hotel_data_versions`, and two more were added after the plan (`hotel_storage`, `booking_signatures`). The starting migration (S7) and the hotel template (S8) must include all of them, not only the four trigger functions the plan names.
3. **The sync check that a change id belongs to a hotel** (`record()` in `src/server/sync.ts`) goes away when `sync_changes` is per hotel. S9 replaces it with a check that the device belongs to the hotel.
4. **Files and restores.** A restore of the database does not restore files in the private bucket or in an owner's Google Drive, and the Google token is encrypted with `PHOTO_ENCRYPTION_KEY`. S15 covers both.
5. **Connection limits.** The app opens up to 10 connections per running copy, and Vercel can run many copies. S14 lowers it to 1 to 3.
6. **Rules to rewrite.** `CLAUDE.md` names Prisma and the migration rules. S1 and S7 update them, with the README and `docs/migrations.md`.
7. **Two claims to recheck before S3:** the pinned stable Drizzle version, and the pooler's handling of `set_config(..., true)`.

## Order of work and tasks

| Part | Task | Issue | Title |
| --- | --- | --- | --- |
| 1. Make changes safe | S1 | [#111](https://github.com/kamaleshdas1997/hms/issues/111) | Run every check on every pull request |
| | S2 | [#19](https://github.com/kamaleshdas1997/hms/issues/19) | Set up daily backups with a restore test |
| 4. Supabase | S14 | [#126](https://github.com/kamaleshdas1997/hms/issues/126) | Prepare the Supabase projects |
| 2. Drizzle, database unchanged | S3 | [#113](https://github.com/kamaleshdas1997/hms/issues/113) | Describe the database in Drizzle |
| | S4 | [#114](https://github.com/kamaleshdas1997/hms/issues/114) | Run Drizzle through `withDb`, with the audit log for both clients |
| | S5 | [#115](https://github.com/kamaleshdas1997/hms/issues/115) | Convert the platform files and the audit log |
| | S6 | [#116](https://github.com/kamaleshdas1997/hms/issues/116) | Convert the hotel files |
| | S7 | [#117](https://github.com/kamaleshdas1997/hms/issues/117) | Build the migration runner and remove Prisma |
| 3. A schema per hotel | S8 | [#124](https://github.com/kamaleshdas1997/hms/issues/124) | Write the hotel schema |
| | S9 | [#125](https://github.com/kamaleshdas1997/hms/issues/125) | Choose the schema for each request |
| | S10 | [#127](https://github.com/kamaleshdas1997/hms/issues/127) | Create a schema when a hotel is onboarded |
| | S11 | [#128](https://github.com/kamaleshdas1997/hms/issues/128) | Test isolation between schemas |
| | S12 | [#129](https://github.com/kamaleshdas1997/hms/issues/129) | Remove the hotel tables from `hms` |
| | S13 | [#130](https://github.com/kamaleshdas1997/hms/issues/130) | Run daily jobs and show totals across hotels |
| 4. Backups and release | S15 | [#131](https://github.com/kamaleshdas1997/hms/issues/131) | Back up and restore one hotel |
| | S16 | [#132](https://github.com/kamaleshdas1997/hms/issues/132) | Deploy and roll back from GitHub (replaces #57, #64, #65) |
| | S17 | [#133](https://github.com/kamaleshdas1997/hms/issues/133) | Go live |

S14 comes early because S10 needs the `hms_provisioner` login it creates. S2 (#19) must be done before any real hotel is added.

## Risks

- **Rewriting every query (S5, S6).** Money and dates are the sensitive parts: Prisma gives a date as midnight UTC and the Postgres driver uses local midnight, which can move a booking by a day in India. The database stays the same during Part 2 and the current tests must pass as they are.
- **Changes made while the rewrite runs.** New features in `src/server` during S5 and S6 cause conflicts. Pause them, or finish a feature file first.
- **One database for every hotel.** A bad migration or a very busy hotel can affect all of them. That is why each hotel has its own backup (S15), and why a failed migration stops the deploy (S16).
- **A migration that stops halfway.** Some hotels would be ahead of others. The record of each schema and the rule that every migration works with the previous release keep both working.
- **Testing only in CI.** Each change is proven after a push to `develop`, so steps are kept small, and `main` is moved forward only from a green `develop`.
