# Run the app locally

## You need

- Node.js 22.9 or later
- Docker, installed and running
- Git

## First time

**1. Get the code and install**

```bash
git clone -b develop https://github.com/kamaleshdas1997/hms.git
cd hms
npm install
cp .env.example .env
```

**2. Start the local database and login service** (the first start downloads images, so it takes longer)

```bash
npm run supabase:start
npx supabase status
```

**3. Fill in `.env`**

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The publishable key from `npx supabase status` |
| `SUPABASE_SECRET_KEY` | The secret key from `npx supabase status` |
| `PHOTO_ENCRYPTION_KEY` | The output of the command below |
| `PHOTO_STORE` | Add this line: `PHOTO_STORE=memory`. ID photos are then kept only until the app stops, because local file storage is not started. |

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

The other values work as they are. Never commit `.env`.

**4. Set up the database and your login**

```bash
npx prisma migrate dev
npm run db:app-login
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
npm run supabase:start
npm run dev
```

After pulling new code, also run `npm install` and `npx prisma migrate dev`.

To stop, press Ctrl+C, then run `npx supabase stop`. Your data is kept.

## Tests

The local Supabase must be running. Tests use their own databases, not your development data.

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
- "Cannot connect to the Docker daemon" means Docker is not running.
