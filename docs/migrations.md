# Migrations: compatible with the previous release, and a way to undo

1. **Compatible with the release before it.** The deploy applies migrations first, then deploys the app. If the new app fails its smoke check, the previous app is restored while the database keeps the new migration. So a migration must not break the previous release: add columns and tables first (nullable or with defaults), move the app over, and remove old columns only in a later release.
2. **A reviewed way to undo.** Each new migration folder holds a `down.sql` next to `migration.sql`, made as the README describes and checked by hand (row-level security and other hand-written SQL are added by hand). It is applied as a **new** migration. An applied migration is never edited or deleted.
3. **Migrations that remove data** need a backup first.

`tests/migrations-undo.test.ts` fails when a migration newer than 20261226150000 has no `down.sql`. Earlier migrations were written before this rule and are not required to have one.
