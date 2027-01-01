# Migrations: compatible with the previous release, and a way to undo

The database has two kinds of migration, both plain SQL files applied by `npm run db:migrate` (`scripts/migrate.ts`):

| Folder | Applied to | When |
| --- | --- | --- |
| `drizzle/platform/NNNN_name.sql` | the `hms` schema: hotels, users, plans, permissions, audit log, devices, data versions | once |
| `drizzle/hotel/NNNN_name.sql` | the schema of **each hotel**: rooms, bookings, guests, payments, bills, expenses, sync changes | once for every hotel, and all of them for a new hotel |

In a hotel file, `__SCHEMA__` is the hotel's schema name and `__HOTEL_ID__` its id: the runner puts both in (they were checked before: the name is lowercase letters, digits and underscores, and the id is a UUID). Write every table of the hotel as `__SCHEMA__.table`, and every platform table as `hms.table`.

1. **Compatible with the release before it.** The deploy applies migrations first, then deploys the app. If the new app fails its smoke check, the previous app is restored while the database keeps the new migration. So a migration must not break the previous release: add columns and tables first (nullable or with defaults), move the app over, and remove old columns only in a later release.
2. **A way to undo: a new migration.** An applied migration is never edited or deleted: its checksum is in `hms.schema_migrations` and `npm run db:migrate` stops when it has changed. To undo one, write the next migration that reverses it.
3. **All or nothing.** Each file and its record are written in one transaction, for one schema at a time. A hotel whose migration fails keeps its old state, and the run stops and says which schema.
4. **Migrations that remove data** need a backup first (`scripts/list-migrations.mjs` flags them).
5. **A hotel-table change needs every walls check:** keep the hotel id, the row-level security policy and the `<table>_own_hotel` check that the baseline puts on every hotel table, and add an isolation test.

A new hotel is made by `src/server/provision.ts`: in one transaction it applies every file of `drizzle/hotel` to the new schema, records them, and moves the hotel from `provisioning` to `active`. If that fails the hotel stays `provisioning` (closed), and the super user finishes it later.
