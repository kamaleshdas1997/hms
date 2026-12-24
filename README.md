# Hotel management system

An internal app for running hotels: rooms, bookings, guests, payments, GST bills and reports. It has three roles: super user (app owner), hotel owner and manager. It is not a public booking site.

**Status:** planning is done and building has started. The commands below apply once task [#1](https://github.com/kamaleshdas1997/hms/issues/1) is merged, and deployment once [#57](https://github.com/kamaleshdas1997/hms/issues/57) is merged.

## Documents

| File | What it holds |
| --- | --- |
| [docs/plan.md](docs/plan.md) | What the app does and why |
| [docs/task-flow.md](docs/task-flow.md) | The order to complete the tasks, with a checkbox for each |
| [docs/tasks.md](docs/tasks.md) | Full details and "done when" checks for each task |

## How we work through tasks

1. Pick the next unticked task in [docs/task-flow.md](docs/task-flow.md) whose needed tasks are all ticked.
2. Build it on a branch and open a pull request with `Closes #<issue>`.
3. **When the task is complete, tick its box in `docs/task-flow.md` in that same pull request.** This is a standing rule for everyone, including Claude.

## Stack

| Part | Choice |
| --- | --- |
| App | Next.js with React and TypeScript, installable as a PWA |
| Offline | Data is saved on the device first, then synced when the internet returns |
| Database | PostgreSQL on Supabase, with row-level security between hotels |
| Login | Supabase Auth, with roles and permissions in our own tables |
| Data access and migrations | Prisma ORM 7 |
| ID photos | Private Supabase Storage bucket (assumed) |
| CI/CD | GitHub Actions |
| Hosting | Vercel (assumed, not decided yet) |

Prisma is pinned to version 7 because [Supabase's Prisma guide](https://supabase.com/docs/guides/database/prisma) uses that workflow. Version 8 has different migration commands, so upgrade on purpose and not by accident.

## Local setup

You need Node.js 22 or later, Docker, and Git.

```bash
git clone https://github.com/kamaleshdas1997/hms.git
cd hms
npm install
cp .env.example .env          # then fill in the values
npx supabase start            # local Postgres and Auth, prints the local keys
npx prisma migrate dev        # apply migrations
npx prisma generate
npm run dev
```

## Environment variables

Only names are listed here. Real values go in `.env` locally, in the hosting settings, and in GitHub environment secrets. Never commit them.

| Name | Used for | Secret |
| --- | --- | --- |
| `DATABASE_URL` | App queries, through Supabase's transaction pooler (port 6543, with `?pgbouncer=true`) | Yes |
| `DIRECT_URL` | Prisma migrations, through the session pooler (port 5432) | Yes |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project address | No |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Login from the browser | No |
| `SUPABASE_SECRET_KEY` | Creating users from the server. It bypasses row-level security. | Yes |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Deployment, in GitHub Actions only | Yes |

New projects should use the publishable and secret keys. Supabase is [retiring the older `anon` and `service_role` keys](https://supabase.com/docs/guides/api/api-keys).

**Two database users are needed.** Supabase's Prisma guide creates a `prisma` user with `bypassrls`, which ignores row-level security. Use a user like that only in `DIRECT_URL`. The user in `DATABASE_URL` must not have `bypassrls`, or one hotel could see another hotel's data.

## Deployment

GitHub Actions runs these steps ([#57](https://github.com/kamaleshdas1997/hms/issues/57)):

1. **Every pull request:** lint, type check, tests, and all migrations against an empty Postgres.
2. **Merge to the production branch:** the same checks, then an approval for production.
3. **Database:** `npx prisma migrate deploy`. If it fails, the app is not deployed.
4. **App:** build and deploy.
5. **Smoke check:** open the app and check login and the database connection. If it fails, the previous release is restored automatically.

## Rollback

Roll back the app first. It is quick and does not touch data. Change the database only if the app rollback is not enough.

### App

Run the rollback workflow in GitHub Actions and choose the release to restore. On Vercel it runs:

```bash
vercel rollback <deployment-url>
```

- After a rollback, Vercel stops putting new deployments live until you run `vercel promote <deployment-url>`.
- Vercel's free Hobby plan can only go back to [the previous deployment](https://vercel.com/docs/instant-rollback). Paid plans can go back further.

### Database

Prisma has no single "undo" command, so the way back is prepared with each change.

- **Keep changes compatible.** Add new columns first, move the app over, and remove old columns in a later release. The previous release then still works with the new database.
- **Prepare the undo script before creating the migration.** After editing the schema, run the command below and keep the reviewed `down.sql` in the new migration's folder. Row-level security policies and other hand-written SQL are not included, so add their undo by hand.

  ```bash
  npx prisma migrate diff --from-schema prisma/schema.prisma --to-migrations prisma/migrations --script > down.sql
  ```

- **To undo a migration that succeeded:** restore the old schema and create a new migration from the undo script. Never delete or edit an applied migration.
- **To recover from a migration that failed:** run the undo script, then mark it as rolled back.

  ```bash
  npx prisma db execute --file prisma/migrations/<migration>/down.sql
  npx prisma migrate resolve --rolled-back <migration>
  ```

- **An undo script does not bring back deleted data.** Restore that from a backup. Take one before any migration that removes data.

The database steps follow [Prisma's guide to down migrations](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/generating-down-migrations).

## Security

This repository is public. Never commit secrets, guest details, ID photos or real hotel data.
