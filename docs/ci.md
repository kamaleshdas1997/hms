# Checks on every change

There is no local database for the tests: they run in GitHub Actions, so a change is trusted once its checks are green. Only `develop` and `main` are used, with no work branches: each push to `develop` runs the checks, a failure is fixed in the next commit (or the last green commit is restored), and `main` is updated, as a fast-forward, only from a `develop` whose checks are green.

| Workflow | Runs when | What it does |
| --- | --- | --- |
| `checks.yml` | Every pull request into `develop` or `main`, every push to those two, and by hand | `What changed` (`scripts/changed-areas.mjs`) decides which jobs run: `Workflow files` for a workflow change; `Lint, types and build` (and the dependency audit) for app code; `Migrations and tests` (a Supabase started in the job, then `npm test`) for app code or the database; `Browser tests` (Playwright) for app code. Documents run nothing. |
| `reset-dev-database.yml` | By hand only, after typing `WIPE` | **Deletes every dev schema and table** (not the logins in Supabase Auth) and creates nothing; the next `db:migrate` builds it again |
| `deploy-dev.yml` | A push to `develop` that changes `drizzle/`, and by hand | Lint, then the migrations on the dev database |

`checks.yml` can also be called by a deploy workflow (`workflow_call`), which gets what changed as outputs.

## Branch rules (set once in GitHub)

These are settings of the repository, not files, so they are made by hand under Settings, Branches (or Rulesets). They need `checks.yml` to have run once so that its job names can be chosen.

- `develop`, `main` and `release`: require the checks `Lint, types and build`, `Migrations and tests` and `Browser tests` before a merge. A job that was skipped because its files did not change counts as passed.
- `main` and `release`: allow only fast-forward updates, so that each holds only commits that are already on the branch before it (`develop` → `main` → `release`), and production runs a tested commit.
- No force pushes or deletion on any of the three.
