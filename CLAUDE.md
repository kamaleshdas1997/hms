# Working rules

- Branches: work goes to `develop`, then `main`, then `release` (where the version is set). There is no local database: every test runs in GitHub Actions. Only `develop` and `main` are used (no work branches): a push to `develop` runs `checks.yml` (lint, types, build, the tests and the browser tests, each only when its files changed); a failing run is fixed in the next commit or the last green commit is restored, and `main` is only updated from a green `develop`. `deploy-dev.yml` runs `prisma migrate deploy` on the dev database when `prisma/` changes on `develop`. See [docs/ci.md](docs/ci.md) and the README.
- Follow the order in [docs/task-flow.md](docs/task-flow.md). Before starting a task, read its GitHub issue.
- When a task is complete, tick its box in `docs/task-flow.md` in the same pull request, and write `Closes #<issue>` in the pull request. Tick it only when every acceptance criterion is met and tests pass.
- Stack: Next.js (React, TypeScript), PostgreSQL and Auth on Supabase, Prisma for data access and migrations, GitHub Actions for deployment and rollback. See [README.md](README.md).
- The app works offline by default. Front desk screens read and write the device's local data first.
- Every hotel-owned table needs a hotel id, a row-level security policy, and an isolation test.
- Never edit a migration that has been applied. Undo it with a new migration.
- This repository is public. Never commit secrets, guest data or real hotel data.
- No N+1 queries. A list or a batch costs the same number of database queries however many rows it has: read all the rows you need with one `findMany` (`where: { id: { in: ids } }`) or one `include`, and write them with one `createMany`. Never `await` a query inside a loop over rows. A test that counts queries (`countQueries` in `src/server/db.ts`, see `tests/queries.test.ts`) goes with each new list or batch.
- Cache only data that is the same for every hotel (`src/server/cache.ts`: the plans' own terms). Never cache a hotel's bookings, payments, bills, guests, reports, permissions or plan.
