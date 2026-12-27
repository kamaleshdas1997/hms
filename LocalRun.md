# Run the app locally

No Docker needed. The database, login service and file storage run as ordinary programs on your computer.

## You need

- Node.js 22.9 or later
- Git
- A Mac with an Apple chip (M1 or later) and macOS 14 or later, or Linux (Ubuntu 22.04 or later)
- About 2 GB of free disk space

On Windows or an Intel Mac this does not work: there the local database needs Docker, see the [README](README.md#local-setup).

## First time

**1. Get the code and install**

```bash
git clone -b develop https://github.com/kamaleshdas1997/hms.git
cd hms
npm install
cp .env.example .env
```

**2. Start the local database and login service** (the first start downloads them)

```bash
npm run local:start
npm run local:status
```

**3. Fill in `.env`**

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `PUBLISHABLE_KEY` from `npm run local:status` |
| `SUPABASE_SECRET_KEY` | `SECRET_KEY` from `npm run local:status` |
| `PHOTO_ENCRYPTION_KEY` | The output of the command below |

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

The other values work as they are. Never commit `.env`.

**4. Set up the database and your login**

```bash
npx prisma migrate dev
npm run db:app-login
npm run storage:create-bucket
npm run user:create-super -- you@example.com "Your Name"
```

The last command prints a temporary password, once. Copy it.

**5. Start the app**

```bash
npm run dev
```

Open http://localhost:3000, log in with that email and temporary password, and choose a new password. There is no sample data: add a hotel, then log in as its owner with the password the app shows you.

## Every day

```bash
npm run local:start
npm run dev
```

After pulling new code, also run `npm install` and `npx prisma migrate dev`.

To stop, press Ctrl+C, then run `npm run local:stop`. Your data is kept.

## Tests

The local database must be running (`npm run local:start`). Tests use their own databases, not your development data.

```bash
npm run lint
npm run typecheck
npm test
npx playwright install chromium   # once, before the browser tests
npm run test:e2e                  # browser tests, desktop and phone sizes
```

## Good to know

- Emails such as password resets are not sent. Read them at http://127.0.0.1:54324.
- Forgot a password? `npm run user:reset-password -- you@example.com`
- Running without Docker is a new, experimental part of the Supabase command line tool. If it stops working after an update of that tool, look at [its guide](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes) first.
