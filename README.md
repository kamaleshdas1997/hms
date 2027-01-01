# Hotel management system

An internal app for running hotels: rooms, bookings, guests, payments, GST bills and reports. It has three roles: super user (app owner), hotel owner and manager. It is not a public booking site.

**Status:** planning is done and building has started. Login, password reset, hotel onboarding, managers, manager permissions, suspending hotels, support access and the installable app layout work. Deployment applies once [#57](https://github.com/kamaleshdas1997/hms/issues/57) is merged.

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
| Data access | Drizzle ORM (`src/server/schema`) |
| Migrations | SQL files in `drizzle/platform` (the `hms` schema) and `drizzle/hotel` (one schema for each hotel), applied by `npm run db:migrate` |
| ID photos | Private Supabase Storage bucket (assumed) |
| CI/CD | GitHub Actions |
| Hosting | Vercel (assumed, not decided yet) |

Drizzle ORM is pinned to an exact version, so an upgrade is a choice and not an accident.

**One schema for each hotel.** The `hms` schema holds the platform's tables (hotels, users, plans, permissions, audit log, devices). When the super user adds a hotel they type its schema name in lowercase (for example `grand_palace`: lowercase letters, digits and underscores, 3 to 40 characters, never changed afterwards). The app then creates that schema from `drizzle/hotel` and the hotel's rooms, bookings, guests, payments, bills and expenses are kept there and nowhere else.

## Local setup

You need Node.js 22 or later, Docker, and Git.

```bash
git clone https://github.com/kamaleshdas1997/hms.git
cd hms
npm install
cp .env.example .env
npm run supabase:start        # local Postgres and Auth
npx supabase status           # shows the publishable and secret keys: put both in .env
npm run db:migrate            # apply migrations (the platform's, then every hotel's schema)
npm run db:app-login          # create the web app's own database login
npm run user:create-super     # the login of admin@hms.com (the row came with the migration); or, for a hosted project, asking for its settings: bash scripts/create-super-user.sh
npm run dev                   # http://localhost:3000
```

The last command but one prints a temporary password, which you replace at your first login. Then add a hotel, and log in as its owner with the password the app shows you.

| Command | What it does |
| --- | --- |
| `npm test` | Tests roles, the forced password change, isolation between hotels and the audit log |
| `npm run test:e2e` | Builds the app and tests it in a browser, on desktop and phone sizes. Run `npx playwright install chromium` once first. |
| `npm run lint`, `npm run typecheck` | Checks the code |
| `npm run user:reset-password -- person@example.com` | Gives someone a new temporary password, for when they cannot use the reset link |

Tests need the local Supabase to be running. They use databases of their own (`hms_test` and `hms_e2e`), so your development data is safe. They do leave test logins ending in `@example.com` in the local Supabase Auth.

## How access works

- **Login:** Supabase Auth keeps the passwords. Our `hms.users` table has the same id, plus the person's name and whether they must change their password. A Supabase login works only after our own login page has recorded it in `hms.sessions`, which is also how an idle login ends.
- **Permissions:** the catalog and its wording are in `src/shared/permissions.ts`. Who may change manager permissions is one rule there, `canEditManagerPermissions`. The database repeats it in the `role_permissions` policies, so change both.
- **Isolation:** every query runs through `withDb` in `src/server/db.ts`, which tells Postgres who is asking and for which hotel. The policies then check that the person really belongs to that hotel.
- **A new hotel-owned table** needs a `hotel_id`, row-level security with `hms.app_can_access(hotel_id)`, grants for `hms_app`, and a line in `tests/isolation.test.ts`. That test fails if one is missing.
- **Where tables live:** in the `hms` schema. Supabase publishes the `public` schema through its Data API, so nothing goes there.

## Environment variables

Only names are listed here. Real values go in `.env` locally, in the hosting settings, and in GitHub environment secrets. Never commit them.

| Name | Used for | Secret |
| --- | --- | --- |
| `DATABASE_URL` | App queries, through Supabase's transaction pooler (port 6543, with `?pgbouncer=true`) | Yes |
| `DIRECT_URL` | Migrations, making a hotel's schema, and the user commands, through the session pooler (port 5432) | Yes |
| `PROVISIONER_URL` | Optional: a login that may only create schemas and tables, for making a hotel's schema. `DIRECT_URL` is used when it is empty. | Yes |
| `NEXT_SUPABASE_URL` | Supabase project address | No |
| `NEXT_SUPABASE_PUBLISHABLE_KEY` | Login | No |
| `SUPABASE_SECRET_KEY` | Creating users from the server. It bypasses row-level security. | Yes |
| `SESSION_IDLE_MINUTES` | Minutes without activity before a login ends. 30 if left out. | No |

New projects should use the publishable and secret keys. Supabase is [retiring the older `anon` and `service_role` keys](https://supabase.com/docs/guides/api/api-keys).

**Two database users are needed.** The table owner (`postgres`, or a `prisma`-style user with `bypassrls`) ignores row-level security. Use a user like that only in `DIRECT_URL`. The user in `DATABASE_URL` must not have `bypassrls`, or one hotel could see another hotel's data. `npm run db:app-login` creates it from `DATABASE_URL`, and the app refuses to start its database connection with an unsafe user.

## Two-step login

Anyone can switch it on at **Two-step login** in the account menu: scan the picture with an authenticator app and type one code. Ten recovery codes are shown once and stored hashed. Switching it off needs the password and a current code. Wrong codes count towards the same lockout as wrong passwords (`hms.security_settings`). Using a recovery code switches two-step login off, so set it up again. A lost phone is reset by the super user for owners and by the owner for managers on the Managers page; each reset is in the history of changes. The offline front desk PIN is not affected: it unlocks the device, and the code is asked only when logging in online.

## Foreign guests and Form C

A guest has a nationality (Indian unless changed). For any other nationality the booking form asks for the passport and visa details Form C needs, and they are required (`src/shared/foreign-guest.ts`); they are checked again on the server. They can be typed offline. The Form C export (`/api/form-c`, also `?guestId=` for one guest) is no longer a card on the Bookings screen; the address still works: a CSV of the foreign guests of those stays, for people with the permission to view ID details, internet only, each export in the audit log. The app does not file Form C and says so wherever it shows the details. **The field list has not been compared with the current official Form C** (I could not open it from the build environment), so #34 stays unticked until someone checks it. Guests of Nepal and Bhutan, who need no visa, are not treated specially yet.

## Guest ID, signature and the police register

The plan is in [docs/guest-id-and-police-report.md](docs/guest-id-and-police-report.md).

- **ID photos.** Up to 2 per guest, picked together in the booking form (JPEG, PNG or WebP), each with a preview and its saved size. The browser makes them smaller (WebP, 2400 px, quality 90) and the server stores them again that way, without location data, encrypted, in the private bucket.
- **ID type and number.** Aadhaar, Driving licence, Passport or Others (the person types its name). A booking for a new guest does not save without its main guest's type, number and at least one photo. The number is encrypted by the server with the same kind of key as the photos (`PHOTO_ENCRYPTION_KEY`) before it reaches the database. Lists and snapshots hold only its last 4 characters. The whole number needs the "view saved ID photos" permission (`GET /api/guests/id-number/<id>`) and each look is in the audit log. A foreign guest's passport number is asked once, with the Form C details. Older bookings without an ID show "ID missing" and are not blocked.
- **Signature.** Optional, drawn on the screen with a finger or stylus, with the guest's agreement. Stored like an ID photo (`hms.booking_signatures`) and sent offline like one.
- **Police register.** *Police report* in the menu (for people who may view IDs): choose a month, download an `.xlsx` with one row per booking that was stayed in, the main guest's details and ID number, the ID photos at 480 px and the signature. A month is made in files of up to 100 bookings (a file of 100 is about 5 to 10 MB). Made when asked, never kept, rate limited, and each file is in the audit log. ExcelJS builds it: it is used only to write files, so the unreviewed `unzipper` advisory is listed in `scripts/check-audit.mjs`.
- **Retention.** The daily job `npm run photos:retention` erases signatures and clears ID numbers with the photos, by the same period (still undecided, so off).
- **Fewer downloads.** A device asks `GET /api/offline/version` (one read of the hotel's data version, kept by triggers) before it downloads its snapshot, and downloads only when the number moved, or after 30 minutes. It asks after sending changes and at most every 5 minutes otherwise.

## ID photo retention

How long ID photos are kept is **not decided yet**, so automatic deletion is off. The super user sets the number of days after checkout on the Hotels page (it shows a warning while it is off). `npm run photos:retention` erases expired photos from storage, marks them erased in the list (the guest and bookings stay, with a note), writes an audit entry for each, and exits with an error if any could not be erased; the failed ones are tried again at the next run. Run it by hand (or from your own scheduler) with `DIRECT_URL`, `NEXT_SUPABASE_URL` and `SUPABASE_SECRET_KEY` set; no workflow runs it now. Photos still waiting on a device past the period are erased there at the next sync. Copies in backups are not touched by the job: keep the backup period no longer than the retention period, so that they disappear by themselves.

## Suspending a hotel and support access

On the Hotels page, **Manage** lets the super user suspend a hotel or open it for support. A suspended hotel shows its owner and managers a message, and the database shows them nothing from it. Support access needs a written reason and shows a banner. The super user then acts as the hotel's owner, and the start, the end and every change in between are in the audit log under their name, marked as support. A support session ends when the super user ends it, logs out, or is idle too long.

**Default permissions** (super user menu) sets what new hotels start with. Existing hotels keep their own.

## Working offline

After one online login, the device keeps the selected hotel's working data in its own database (IndexedDB, via Dexie, in `src/local`). Screens read and save only through `Store` in `src/local/store.ts`. A save writes the record and a line in the `outbox` together; sending the outbox is #10. New records get a UUID version 7, so ids never clash between devices. The device keeps bookings from 30 days back to 365 days ahead (`src/shared/offline.ts`), plus rooms, prices, GST rates and settings. `/api/offline/snapshot` sends this data; each later task adds its table to `src/server/snapshot.ts`.

**Sync.** Each saved change waits in the `outbox` with an id made on the device. `src/local/runner.ts` sends them in order to `POST /api/offline/sync` when the app opens, when the connection returns, when the person comes back to the screen, after a save and every 30 seconds (iPhones cannot sync in the background). The server (`src/server/sync.ts`) checks login, hotel, permission and the business rules again for each change, keeps the id so a repeat does nothing, and writes the device's time and its own receiving time to `sync_changes` and the audit log. A refused change moves to "Needs attention" on the front desk with the reason, until the person dismisses it. A task that adds a table calls `registerSyncTable` with its permission and rules.

**Conflicts.** The server's copy is final. Rules per record type are in [docs/sync-rules.md](docs/sync-rules.md): different fields are merged, the same field keeps the server's value and the second person picks, payments only grow, and a change that breaks a rule (a double booking) goes to Needs attention with choices. Each is in the audit log.

**Securing a device.** The first online login registers the device (`/api/offline/device`); the owner sees every device of the hotel on **Devices** and can remove one. A removed device is refused at its next sync or download and then clears its data. Each person sets a 6 digit PIN on the device. The PIN turns into a key (PBKDF2, 310,000 rounds) that locks a random data key, and everything stored on the device except ids and dates is sealed with AES-256-GCM (`src/local/crypto.ts`, `encrypt.ts`, `vault.ts`). After 5 wrong PINs the device locks for 15 minutes. Offline access ends after 7 days without a sync (set `OFFLINE_ACCESS_DAYS` to change it), and then needs an online login. A person who loses access (removed, hotel suspended) or a permission has their offline changes **held** on **Held changes** for the owner to approve or discard, and their device clears its data. Logging out warns about changes that have not synced. If someone forgets their PIN they log in online again; anything not yet synced on that device is lost.

The front desk page (`/desk`) opens with no internet, also after a restart. It holds no personal data, so the service worker may keep it. Changing the local database: add a new Dexie version in `src/local/db.ts`, never edit a shipped one, and keep the outbox through the upgrade (tested in `tests/local`).

Needs the internet: first login, password reset, hotel onboarding, staff, permissions, plans, credit notes and exports.

## Rooms and prices

Room types and rooms are set up under Rooms and Room types in the menu (permission `room.edit`). Prices are whole paise, entered as rupees, and are shown as before GST or including GST according to Hotel details. The owner types the GST rate of each room as a percentage; the form fills in the usual one for the price (5% up to ₹7,500 a night, 18% above, `USUAL_GST` in `src/shared/money.ts`) until they do. A new rate applies to new bookings only. A room's page shows the price, GST (CGST and SGST), each deduction and the net income per night. Deductions come off the price before GST, and GST is never income. Rooms are never erased, only hidden, so past bookings keep working. Rooms and prices are read offline from the device's copy, and changing them needs internet.

## Bookings

A booking (`hms.bookings`) has one row per night (`hms.booking_nights`). Each night holds its room and the price, GST rate and deductions as they were when it was booked, so changing a room's price later never changes an existing booking. A stay can move to another room partway, because the room is kept per night.

The database enforces the room rule itself: a unique index allows one *active* night per room, so two bookings saved at the same moment cannot both win. Checkout day is not a night, so a guest can check in on the day another checks out. Cancelled and no-show bookings are not active, which frees the room. Bookings are cancelled, never erased.

A booking made offline shows as "not confirmed yet" (`Store.isConfirmed`) until its change reaches the server. If another device took the room first, the later booking goes to Needs attention with the free rooms offered.

The booking form is on the front desk page (`/desk`, then Bookings), so it opens and works offline like the rest of the desk: it reads rooms, prices and GST rates from the device, offers only rooms that are free on the chosen dates, shows the total as the person types, and saves to the device first. The charged price can differ from the listed price for one booking; the listed price stays visible. Editing keeps the price of nights already agreed.

The calendar (`/desk`, then Calendar) shows rooms as rows and days as columns, built by `buildCalendar` in `src/shared/bookings.ts` from the device's own copy. Booked, checked in and checked out stays are coloured and labelled with text too. A room under repair is shown from the blocks passed to the calendar; the screen to mark a room under repair arrives with #40. Choosing an empty night opens the booking form with the room and date filled in, and choosing a booking opens it.

Guests are records of their own (`hms.guests`), kept in the hotel and on every device, so a returning guest can be found by name or phone and reused, in that hotel only. A booking lists its guests (`hms.booking_guests`) with exactly one main guest, who is on the bill; the database enforces the one-main rule. Guests are never erased, so taking one off a booking only removes the link. Adding, changing or removing guests needs the guest permission.

### Check-in and checkout

The Today tab of the front desk lists arrivals, departures and guests staying. Only valid status changes are possible (`canTransition`: booked, checked in, checked out; cancelled and no-show can be put back), the real times are saved (`checkedInAt`, `checkedOutAt`), and each change is in the audit log. Checking out early gives up the unused nights, which frees the room, and staff choose whether the guest pays for the nights stayed or for all the booked nights (the unused nights become charges with the price and GST they had). A late checkout can add a charge and warns if the room is booked for someone arriving that day. Checkout shows the balance and asks for a tick if money is still due. Doing the same step on two devices is applied once.

### Extending, moving, cancelling

On a booking, staff can extend the stay (added nights use the room's current price unless changed; earlier nights keep their saved price; if the room is taken, other free rooms are offered) or move it to another room from a night on (nights already spent keep their room and price). Offline changes are checked again at sync, and a clash goes to Needs attention with free rooms offered. A booking is cancelled with a reason, or marked a no-show once its check-in date has passed (needs the cancel permission); both free the room at once, the booking stays in the records, and staff can keep part of the money as a charge and refund the rest. A cancelled booking is worth only the charge kept (`totalsOf`).

### Room status

Each room is clean, dirty or under repair (`hms.room_status`, one row per room). A room turns dirty at checkout, and the old room turns dirty when a checked-in guest changes rooms. Staff with the room status permission can change it, with a note and, for repairs, the first night and the day the room should be ready. Marking a repair lists the bookings it affects (they are not cancelled). A room under repair cannot be booked for those nights: the server refuses it, and the device does not offer it. Checking in to a dirty room shows a warning. When devices disagree, the change made later (by the clock of the device that made it) wins, whichever reaches the server first.

### Bills and the GST box

A stay has one bill (`hms.bills`). It starts as a **draft** that is prepared on the device, offline, from the nights, extra charges and GST rates saved on the booking: the amounts are never typed, always worked out (`src/shared/bills.ts`). Payments and the balance show on the bill. GST is charged by default. Taking it off for one bill needs the *remove GST from a bill* permission and a reason; the bill keeps who, when and why, and the audit log records `bill.gst_removed` (and `bill.gst_restored`). The page reminds staff that this does not remove the legal duty to pay GST. A hotel that is not GST registered has no GST box and never charges GST. If a night is charged above ₹7,500 but does not carry the usual rate for such prices, the bill warns and names the usual rate; it still uses the rate saved on the booking. Two devices cannot both keep an active bill for the same stay: the database refuses it and the second is flagged in Needs attention. A draft can be thrown away, which lets the stay have a new bill. Numbering, issuing and the PDF come in #42 and #43.

### Bill numbers and issuing a bill

GST rules allow several number series, so **each registered device has its own series** (`A`, `B`, … `Z`, `AA`, …), given by the server when the device is registered. The hotel's counter only grows, so a series is never given twice, even after a device is removed. A device whose data is lost or cleared registers again and gets a new series. A bill number is `series-year-serial`, like `B-2627-000123`: at most 15 characters, the serial counts up within the series and restarts at 1 each 1 April. The financial year comes from the bill date in the hotel's time zone.

Issuing works offline (`src/local/bill-issue.ts`): the device takes the next serial after its own counter and after any bill of its series the server has told it about, freezes what the bill says (hotel, GSTIN, guest, SAC 996311, lines, taxable value, CGST, SGST) and queues it. An issued bill is final: the database refuses any change to it. If the device clock is set before the last time it talked to the server, or before its last bill, it warns and asks the person to confirm, because the bill date decides the number and year. At sync the server checks that the number belongs to that device's series and year, that it was never used, and works out the GST again from the booking. A difference is flagged on the bill and in the audit log (`bill.gst_differs`) so it can be put right with a credit note (#44); the bill itself is never changed. A device clock ahead of the server is noted (`bill.clock_warning`).

### The bill PDF

An issued bill shows **Open to print** and **Download PDF**. The PDF is drawn on the device from what the bill said when it was issued (`src/shared/bill-pdf.ts`, with `pdf-lib`), so it is the same everywhere, works offline and needs no server. The standard PDF fonts have no ₹ sign, so a small subset of DejaVu Sans is embedded (`public/fonts`, with its licence; the service worker keeps it for offline use). A GST registered hotel's bill shows the GSTIN, the guest, SAC 996311, taxable value, CGST and SGST per line and in total. A hotel that is not registered, or a bill with GST taken off, is a plain "Bill" with no GST fields; the reason GST was taken off is never printed for the guest. **An accountant must check a sample bill before launch** (#43).

### Cancelling a bill: credit notes

An issued bill is never changed. To cancel it, wholly or in part, a person with the *cancel a bill with a credit note* permission (off for managers by default) issues a **credit note** (`src/server/credit-notes.ts`, `POST /api/credit-notes`). It points to the bill, has its own number (`CN-2627-000001`, one series for the whole hotel, in order, restarting each 1 April) and a reason. Credit notes **need the internet** so that the series has one source of numbers; the screen says so and disables the button offline. A note can cover part of the bill, with the GST in the same proportion, but all the notes of a bill never add up to more than the bill: the server checks it under a lock and so does the database. When the notes together cover the whole bill, the bill is marked **cancelled**, which lets the stay have a corrected bill. Each credit note has its own PDF (made on the device, like the bill's) and is in the audit log (`bill.credit_note`, `bill.cancelled`). Credit notes are only ever added: the app cannot change or delete one.

### Reports

Every figure is defined once, in [docs/reports.md](docs/reports.md), and worked out by one function (`buildReport`, `src/shared/reports.ts`) on the server from the data devices have already sent (`GET /api/reports`). Only the owner (`report.view`) can ask; managers are refused by the server. Periods are daily, weekly (Monday to Sunday), monthly, yearly (the financial year) or custom, in the hotel's time zone. Revenue belongs to the night stayed and is before GST; GST is shown apart and is never income; money received is shown by the day it was paid. A test checks the engine against a sample worked out by hand (`tests/reports.test.ts`).

### Payments and refunds

Each booking has a ledger (`hms.payments`): payments, refunds and reversals, each with date, amount, method (cash, UPI or card) and who recorded it. The app has insert and select only, so entries cannot be edited or deleted; a mistake is undone by a reversing entry, which can be made once per entry. The balance and the unpaid, partly paid, paid or paid-in-advance status are always worked out from the entries (`balance` in `src/shared/payments.ts`). A payment above what is due asks for a tick and is shown as an advance. Refunds need the refund permission (off for managers by default), a reason, and cannot total more than the money paid; if refunds from two devices together exceed it at sync, the later one is held for the owner to review.

### ID photos

ID photos go from the booking form, as a change waiting on the device (sealed with the rest of the local data), to the server at sync. The server (`src/server/id-photos.ts`) checks the bytes are a real JPEG, PNG or WebP of at most 10 MB, strips all metadata including the location, compresses it to WebP (long side at most 1800 px, quality 80; it is opened as WebP, which browsers read directly), encrypts the picture with `PHOTO_ENCRYPTION_KEY` (AES-256-GCM) and stores it in the private `id-photos` bucket under `<hotel id>/<48 random hex>`. A guest has at most two photos. The guest's agreement is not asked for in the form. Photos never appear in lists: only a count does. Viewing needs the "View saved ID photos" permission and internet: it makes a link that works for 5 minutes, for the person who asked, and writes an audit entry when it is opened.

Setup once per Supabase project: set `PHOTO_ENCRYPTION_KEY` (`openssl rand -base64 32`, and back it up: without it the photos cannot be read) and run `npm run storage:create-bucket`. The tests use an in-memory store; the real bucket has not been exercised from this build environment, so task #31 stays unticked until a photo has been stored and read back on a real project.

**Google Drive instead of Supabase, per hotel.** The app owner chooses a hotel's store in Hotels ("Where ID photos are kept"); the hotel's owner then connects their own Google Drive in Hotel details with Google sign-in (OAuth, only the `drive.file` permission: files the app makes itself). Files are encrypted before they are stored, so a Drive only holds ciphertext. Until the owner connects, the booking screen switches ID photos and signatures off for that hotel (it says so, with a button to Hotel details for people who may open it), a booking can still be saved without a photo, and the server refuses a photo that arrives anyway: files are never put in another store. Devices learn this from the snapshot setting `photoStorage`. Each stored file's reference says where it is (`gdrive:<hotel id>:<file id>` for Drive), so switching a hotel back or disconnecting never loses track of old files, and the daily retention job erases from the right place (permanently, not to the Drive's bin). The refresh token is kept encrypted with `PHOTO_ENCRYPTION_KEY`. Setup: create a Google Cloud OAuth client (Web application), turn on the Drive API, add `<address>/api/google-drive/callback` as its redirect address, and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI` (see `.env.example`). Until Google verifies the consent screen, only the test users listed there can connect. The code is in `src/server/google-drive.ts`, `hotel-storage.ts` and `photo-store.ts`.

## Installing the app

Open the site in Chrome or Edge and choose Install, or on an iPhone open it in Safari and choose Share, then Add to Home Screen. The app saves its own script and style files on the device, so the layout opens without internet. Pages and data are not saved yet: that is [#9](https://github.com/kamaleshdas1997/hms/issues/9). Only files that are the same for everyone are saved, and a test checks that.

## Slow or dropped database connections

If people sometimes see "Something went wrong", look at the server's log first (in development, `.next/dev/logs/next-development.log`). A database timeout shows as `P2028`, `P2024` or `P2010` ("Operation has timed out"). The cause is almost always distance: every transaction costs several round trips, so a database in another continent makes each page take seconds. Keep the Supabase project in a region near the app and its users (for hotels in India, Mumbai or Singapore), and use the pooler address for `DATABASE_URL`. `/api/health` reports `dbMs`, the time of one small transaction, and the smoke check warns when it is slow.

What the app does about it: working out who is asking takes one transaction, not five or six; a page that reads several things (rooms, room types, the profile, statuses) reads them in one transaction with `readTogether` (`src/server/db.ts`); reading is tried once more after a timeout; the wait for a connection is 15 seconds and a transaction may run 20; and a timeout reaches the person as "The server was slow to answer, so this may not have gone through" with a reference code, never as a refusal of what they were doing (sync keeps such a change and sends it again).

## Hosted Supabase settings

`supabase/config.jsonc` applies to local work only. Set these on the hosted project too, under Authentication:

- Switch **sign-up off**. People are added only by the super user or an owner.
- Minimum password length 10, with letters and digits.
- Raise the rate limit for sign-ins. Logins reach Supabase from our server, so all hotels share one address and one limit.
- **Lock logins after wrong passwords.** After `npm run db:migrate`, open Authentication, then Hooks, add the **Password verification attempt** hook, choose Postgres function and pick `hms.auth_password_attempt`. Without it nothing locks a login that calls Supabase directly. I have not checked which Supabase plans include this hook, so confirm yours does. The numbers are 5 wrong passwords and 15 minutes, and you change them with `update hms.security_settings set max_failed_logins = 5, lockout_minutes = 15;`.
- **Password reset emails.** Set the Site URL to the app's address. Set the email link lifetime to 3600 seconds. In the Recovery email template, use the link from `supabase/templates/recovery.html`. Before launch, add the project's own email sender under SMTP settings, because Supabase's built-in sender is only for testing and allows very few emails.

- **Two-step login.** Under Authentication, then Multi-Factor, switch on **TOTP** (enroll and verify). Locally this is in `supabase/config.jsonc`.

Locally, reset emails go to the mail catcher at http://127.0.0.1:54324.

## Branches and the database workflow

Work flows **develop → main → release**. All new work goes to `develop`; `main` is what is ready to ship; `release` is where the version is set.

Two GitHub Actions workflows are described in [docs/ci.md](docs/ci.md): `checks.yml` runs on every pull request and on pushes to `develop` and `main` (lint, types, build, the tests on a Supabase started in the job, and the browser tests, each only when its files changed), and `.github/workflows/deploy-dev.yml` runs when a change under `drizzle/` (migrations) is pushed to `develop`, and by hand from the Actions tab: `npm run lint`, `npm run db:migrate -- --dry-run`, `npm run db:migrate` on the dev database (the platform, then every hotel schema), then `npm run db:app-login`: it creates or updates the web app's own database login from the secret `DATABASE_URL` (the `hms_web.<project-ref>` URL, port 6543, `?pgbouncer=true`), and is skipped with a warning when that secret is missing. A push that changes nothing under `prisma/` runs nothing.

Setup once: in GitHub, Settings, Environments, create `development` with the secret `DIRECT_URL`, the session pooler of a dev Supabase project of its own (port 5432). A repository secret of the same name also works. Without it the run fails and says why.

There is no automatic app deploy, staging, production deploy, release tagging or photo-erase job now. The migration rules are in [docs/migrations.md](docs/migrations.md). `npm run photos:retention` still exists and can be run by hand with the same variables as the other database commands.

## Rollback

Roll the app back in your hosting settings. Change the database only if that is not enough.

### Database

Every migration is a SQL file that is applied once and recorded, with its checksum, in `hms.schema_migrations` (for each schema: `hms` for the platform, and a hotel's own schema). There is no "down" command: the way back is a **new** migration.

- **Keep changes compatible.** Add new columns first, move the app over, and remove old columns in a later release. The previous release then still works with the new database.
- **To undo a migration that succeeded:** write a new migration that reverses it, in the same folder (`drizzle/platform` or `drizzle/hotel`). Never delete or edit an applied migration: `npm run db:migrate` stops when an applied file has changed.
- **To see what would run:** `npm run db:migrate -- --dry-run`. Each file and its record are saved together, so a file is applied wholly or not at all, and a hotel whose migration fails is left as it was.
- **An undo does not bring back deleted data.** Restore that from a backup. Take one before any migration that removes data.

## Security

See [docs/launch-readiness.md](docs/launch-readiness.md) for the launch checks and what is still open. Every response carries security headers (`src/shared/security-headers.ts`). Login and password pages are limited to 30 posts a minute per address and `/api` to 300 requests a minute; sync to 60 a minute per device and exports to 20 a minute per person. The login pages, sync and exports are counted in the database, so the limit holds across copies of the app (`RATE_LIMIT_AUTH_PER_MINUTE`, `RATE_LIMIT_API_PER_MINUTE`, `RATE_LIMIT_SYNC_PER_MINUTE` and `RATE_LIMIT_EXPORT_PER_MINUTE` change them). The queries rule and the small cache of shared settings are in `CLAUDE.md`. CI runs `npm run audit:deps`. Logs keep error codes and paths, never guest details.

This repository is public. Never commit secrets, guest details, ID photos or real hotel data.

### The owner's report screen

The owner sees a **Reports** button on the front desk. It asks the server for a day, week, month, financial year or custom range, shows the figures, and lets the owner open the bookings or money entries behind each one. The last report opened is kept on the device with the time it was made, so it can still be read offline. Devices that have not synced for a day are listed, because their changes are not in the figures. A year of a 100-room hotel is checked to load in under 3 seconds (`tests/reports-load.test.ts`); to get there, a migration made the row-level security check run once per query instead of once per row (same rule, same isolation tests).

### Plans, subscriptions and invoices

The super user manages these at **Plans and invoices** (`/admin/plans`). Plan prices, limits (rooms, staff, months of report history) and features (such as CSV export) are rows in the `plans` table, edited on that page with no code. The prices are placeholders until the real ones are decided.

- A hotel is moved to a plan from a date, with an optional end date. Every change is kept in `subscription_changes` with the terms as they were then, so editing a plan later does not rewrite history.
- Only an Enterprise hotel can have its own price and limits.
- An invoice copies its amount when it is made and never follows the plan's price. It is marked paid by hand (date and a note such as a bank reference), or cancelled; a paid invoice is not changed again. `gateway` and `gateway_ref` are there for a payment gateway later.
- The owner can read their own hotel's plan, history and invoices; managers cannot. Changing plans and invoices is the super user's alone, enforced by row-level security as well as the app.

### Plan limits

The server enforces each hotel's plan (its own terms for an Enterprise hotel), in `src/server/limits.ts`:

- **Rooms** and **managers** above the limit are refused with a message that says how many fit, including when adding many rooms at once. Hidden rooms and removed managers do not count; the owner is not counted as staff.
- **Report history** follows the plan (3 months, 1 year or all): a report, GST summary or expense list that starts earlier is refused.
- **Export to Excel** needs the plan's `csv_export` feature (the code name is unchanged; Growth and up by default).
- Moving to a smaller plan deletes nothing; it only stops adding more. The owner sees use against the limits at **Plan and use** (`/hotel/plan`).
- Offline changes (bookings, guests, payments, room status, bills) never add rooms or managers, so no limit can refuse a synced change and nothing is lost. If a future offline change can add rooms or staff, it must call the same checks and park refused changes for review, like other held changes.

### When a plan ends

A plan (or trial) covers its last day in full. After it there is a **grace period** (7 days by default, set per plan on the Plans page), then the hotel is **read-only** (`src/shared/access.ts`):

- The owner and managers see a reminder from 7 days before the end (and on the day), and a notice during grace and read-only. The desk computes this on the device from the plan end date in the snapshot, so it also works offline.
- Read-only means people can look and export what the plan allows, but not add or change: rooms, managers, hotel details, expenses and new bookings are refused on the server (`assertWritable`), and the desk shows a notice instead of the booking form.
- A guest already checked in can still be checked out and billed; payments, bills and room status still sync. Any other change a device sends is **held for the owner**, not lost (the held-changes page), and can be reviewed after renewing.
- Renewing (a new end date or no end date, set by the super user) restores full use at once. The super user is never held back.
- Not covered by a browser test: the desk's own read-only screens on a device (the rules are tested as functions and through sync).

### History of changes

The owner sees **History of changes** (`/hotel/history`) on plans with the `audit_history` feature (Pro and Enterprise by default). It reads the audit log of their own hotel as plain sentences ("Asha issued a bill") with before and after values, newest first, and can be filtered by person, action and date. A change the app owner's support staff made while the hotel was open for support is marked as such, without naming the support person (the database does not show other hotels' people to a hotel). Dates in the filter use India time (+05:30).
