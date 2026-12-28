# Hotel app task list

56 tasks in build order. The app is a React web app that works offline by default and syncs when the internet returns. Items marked (assumed) are not in the plan and are easy to change.

Task numbers are GitHub issue numbers, so they are not always in sequence. Tick finished tasks in the [task flow](task-flow.md), not here. See the [plan](plan.md) for the background.

## Phase 1: Foundation

### #1 Set up the React (Next.js), Prisma and Supabase project

Create the application skeleton that every other task builds on: a React web app using Next.js, PostgreSQL on Supabase, Prisma for data access and migrations, and automated checks on each pull request. There is no Tauri desktop app in this plan. Tauri can wrap the same React code later if a hotel needs direct printer or hardware access.

**Depends on:** nothing

**Done when:**

- The interface is built in React with TypeScript and runs in a normal browser, with nothing to install
- Screens do not depend on desktop-only features, so a Tauri wrapper stays possible
- The app starts locally against a local Supabase by following the README only
- Database changes are applied through Prisma migrations
- Lint, type check and tests run automatically on every pull request
- Shared code can run both in the browser and on the server, which offline use needs
- Secrets come from environment variables, with an example file and no real values committed

### #2 Create the core data model with hotel isolation

Add hotels, users, and the link between users and hotels. Every hotel-owned row carries its hotel, and Postgres row-level security keeps hotels apart. One owner can own several hotels, so ownership is a link and not a column on the user.

**Depends on:** [#1](https://github.com/kamaleshdas1997/hms/issues/1)

**Done when:**

- Every hotel-owned table has a hotel id and a row-level security policy
- A test shows that a user of hotel A cannot read, insert, update or delete rows of hotel B, even if application code forgets to filter
- The app connects with a database role that cannot bypass row-level security
- One user can be linked to several hotels
- Deleting a record hides it instead of erasing it, and normal lists leave it out
- Times are stored in UTC and shown in the hotel's time zone, which defaults to IST
- Prisma sets the current user and hotel for each transaction, and a test shows that row-level security uses them
- The app's database role is separate from the migration role, because the role in Supabase's Prisma guide bypasses row-level security

### #57 Set up deployment and rollback in GitHub Actions

Deploy through GitHub Actions, with a tested way back. The README describes the flow.

**Depends on:** [#1](https://github.com/kamaleshdas1997/hms/issues/1), [#2](https://github.com/kamaleshdas1997/hms/issues/2)

**Done when:**

- A pull request runs lint, type check, tests, and all migrations against an empty Postgres
- A merge to the production branch applies migrations, deploys the app, and runs a smoke check
- If migrations fail, the app is not deployed
- If the smoke check fails, the previous release is restored automatically
- A manual workflow restores a chosen earlier release
- Each migration works with the previous release too, so the app can be rolled back without touching the database
- Each migration has a reviewed way to undo it, applied as a new migration
- Secrets are kept in GitHub environments, and production needs an approval
- One app rollback and one database rollback have been rehearsed on a test environment

### #3 Build login, logout and session timeout

One login page for the super user, owners and managers, using Supabase Auth. Each person lands on the right area for their role.

**Depends on:** [#2](https://github.com/kamaleshdas1997/hms/issues/2)

**Done when:**

- All three roles can log in with email and password, and log out
- Supabase Auth holds the passwords, and the app's own tables never do
- Each Supabase Auth user is linked to one app user, who holds the role and hotels
- An idle session ends after a set period, 30 minutes unless configured (assumed)
- There is no public sign-up page, and sign-up is switched off in Supabase
- A documented command creates the first super user
- A wrong email and a wrong password show the same message

### #4 Force a password change at first login

Every new user is given a temporary password and must replace it before doing anything else.

**Depends on:** [#3](https://github.com/kamaleshdas1997/hms/issues/3)

**Done when:**

- A new user is sent to the change password page after first login
- Until the password is changed, every other page and API call is refused on the server
- The new password must differ from the temporary one and meet the minimum strength rule
- Other sessions of that user end after the change
- The rule applies to super users, owners and managers
- The rule also holds for requests sent straight to Supabase, not only through the app's pages

### #5 Add password reset by email and login lockout

Let people recover their own account, and slow down password guessing.

**Depends on:** [#3](https://github.com/kamaleshdas1997/hms/issues/3)

**Done when:**

- A Supabase Auth reset link arrives by email, works once, and expires after 1 hour (assumed)
- The reset page does not reveal whether an email address has an account
- The account locks for 15 minutes after 5 failed attempts (assumed), and both numbers are configurable
- A reset ends every existing session of that user
- The lockout cannot be avoided by calling Supabase Auth directly
- Emails go through the project's own email sender before launch

### #6 Record an audit log from the start

Record who did what and when, so that history exists before the audit log screen arrives in phase 5.

**Depends on:** [#2](https://github.com/kamaleshdas1997/hms/issues/2)

**Done when:**

- Each entry stores the person, hotel, action, affected record, time, and the before and after values where they apply
- Entries cannot be edited or deleted through the application
- Passwords, reset links and ID photo contents never appear in an entry
- One shared helper writes entries, and later tasks use it
- Login, failed login and password changes are recorded

### #7 Build the permission catalog and server checks

Define the fixed list of permissions from the plan and check them on the server for every action. Owner and Manager start with the default sets in the plan.

**Depends on:** [#3](https://github.com/kamaleshdas1997/hms/issues/3), [#6](https://github.com/kamaleshdas1997/hms/issues/6)

**Done when:**

- The catalog holds the 14 permissions in the plan's table, each with an area, a plain sentence and a risk flag
- A new hotel gets the default Owner and Manager sets
- Manager defaults are off for refunds, credit notes, room and price changes, hotel details, and staff
- Reports can never be given to a manager
- Every protected action is refused on the server without the permission, even if the button is hidden
- Tests cover allowed and refused access for each role

### #8 Build the responsive React app layout, installable as a PWA

Shared layout and navigation for phone and desktop. The menu shows only what the person is allowed to use.

**Depends on:** [#3](https://github.com/kamaleshdas1997/hms/issues/3), [#7](https://github.com/kamaleshdas1997/hms/issues/7)

**Done when:**

- Pages work at phone, tablet and desktop widths without sideways scrolling
- The app can be installed as a PWA on Android, iPhone and desktop Chrome or Edge
- The menu hides areas the person has no permission for
- The app files are saved on the device, so the layout opens without internet
- Forms, loading, empty and error states share the same components

### #9 Open and run the app offline from data on the device

The app works offline by default. Front desk screens read and write a database on the device first, and the server is updated afterwards. The device holds only the selected hotel's working data.

**Depends on:** [#7](https://github.com/kamaleshdas1997/hms/issues/7), [#8](https://github.com/kamaleshdas1997/hms/issues/8)

**Done when:**

- After one online login, the app opens and its front desk screens work with the internet off, including after a restart
- Screens read and save through one shared local data layer, so later tasks do not each build their own
- The device keeps bookings from 30 days back to 365 days ahead (assumed), plus rooms with their prices and GST rates, and settings
- Records made offline get an id that is unique across devices
- The app asks the browser for persistent storage and warns when storage is low or not protected
- An app update never drops changes that are waiting to sync, and changes to the local database are tested
- Work done online only is listed and says so clearly: first login, password reset, hotel onboarding, staff, permissions, plans, credit notes and exports

### #10 Sync changes when the internet returns

Send waiting changes to the server and bring down changes from other devices, without the user doing anything.

**Depends on:** [#9](https://github.com/kamaleshdas1997/hms/issues/9), [#6](https://github.com/kamaleshdas1997/hms/issues/6)

**Done when:**

- Each change is saved in a queue on the device and sent in order when the connection returns
- Sending the same change twice has no extra effect
- The server checks login, hotel, permission and business rules again for every synced change
- Sync runs when the app is open, regains connection or returns to the screen, because iPhones do not support background sync
- Every screen shows offline or online, the number of changes waiting, and the last sync time
- A failed change is retried, and one that the server refuses is shown to the user and never dropped silently
- The audit log keeps both the time on the device and the time the server received the change
- Tests cover a connection lost halfway, a closed app and a wrong device clock

### #11 Handle conflicts between devices

Decide what happens when two people change the same thing while one or both are offline. The server's copy is the final one.

**Depends on:** [#10](https://github.com/kamaleshdas1997/hms/issues/10)

**Done when:**

- Changes to different fields of one record are combined
- Changes to the same field keep the server's version, and the second person sees both values and picks one
- Records that only grow, such as payments, are never overwritten; both entries are kept
- A change that breaks a rule, such as a double booking, goes to a "Needs attention" list with the reason and choices to fix it
- Each conflict and its result is in the audit log
- The rules are written down for each record type, and later tasks add theirs

### #12 Secure offline access on each device

Allow offline use only on known devices, and limit what a lost device or a removed manager can reach.

**Depends on:** [#5](https://github.com/kamaleshdas1997/hms/issues/5), [#10](https://github.com/kamaleshdas1997/hms/issues/10)

**Done when:**

- A device is registered at its first online login, and each hotel has a list of its devices
- Offline unlock uses a PIN for each user, with a limit on wrong tries
- Offline access ends after 7 days without a sync (assumed, configurable), and then needs an online login
- Private data on the device is encrypted, and unlocking needs the PIN
- The owner can remove a device, which blocks its sync and clears its data at the next connection
- A removed manager, a suspended hotel or a changed permission takes effect at the device's next connection, and offline changes made after that point are held for the owner to review
- Logging out warns about changes that have not synced

### #13 Let the super user onboard a hotel

The super user creates a hotel with its name, owner credentials and subscription plan. This needs a basic plans table now; plan limits and expiry come in phase 5.

**Depends on:** [#4](https://github.com/kamaleshdas1997/hms/issues/4), [#7](https://github.com/kamaleshdas1997/hms/issues/7), [#8](https://github.com/kamaleshdas1997/hms/issues/8)

**Open question:** Plan pricing is still open. Build with the placeholder plans and prices, kept as editable data.

**Done when:**

- The super user enters the hotel name, owner name, owner email and plan, and the owner can then log in
- The five plans in the document exist as data: Trial, Starter, Growth, Pro and Enterprise
- The temporary owner password is shown once and must be changed at first login
- An existing owner can be chosen, so one login can own several hotels
- The hotel, owner link, plan and default permissions are created together or not at all
- Only the super user can open this area
- The super user sees a list of hotels with owner, plan and status

### #14 Let the super user suspend and open a hotel

Give the super user control and support access, always leaving a trace. Suspension comes from the first version of the plan.

**Depends on:** [#13](https://github.com/kamaleshdas1997/hms/issues/13)

**Done when:**

- The super user can suspend and reactivate a hotel, and its users see a clear message while it is suspended
- The super user can open a hotel for support only after giving a reason
- A banner shows during support access
- Entry, exit and every change made during support access are in the audit log under the super user's name

### #15 Let the super user manage default permissions

The super user decides which existing permissions the Owner and Manager defaults contain.

**Depends on:** [#7](https://github.com/kamaleshdas1997/hms/issues/7), [#8](https://github.com/kamaleshdas1997/hms/issues/8)

**Done when:**

- The super user can change the Owner and Manager defaults by picking from the existing permissions
- Changed defaults apply to new hotels and to "Reset to default", and do not silently change existing hotels
- Reports cannot be added to the manager default
- Each change is in the audit log

### #16 Let the owner add and remove managers

The owner manages the managers of their own hotel.

**Depends on:** [#4](https://github.com/kamaleshdas1997/hms/issues/4), [#7](https://github.com/kamaleshdas1997/hms/issues/7), [#8](https://github.com/kamaleshdas1997/hms/issues/8)

**Done when:**

- The owner can add a manager with name, email and a temporary password
- The new manager must change the password at first login
- Removing a manager ends their access from their next action when online, or at the next connection when offline, and their past work stays in the records
- An owner sees and changes only staff of their own hotel
- A manager can do this only if the owner has switched the permission on, and cannot raise their own access

### #17 Build the Manager permissions page for owners

The owner switches manager permissions on or off in plain language, for all managers of the hotel.

**Depends on:** [#7](https://github.com/kamaleshdas1997/hms/issues/7), [#8](https://github.com/kamaleshdas1997/hms/issues/8)

**Done when:**

- Permissions are grouped by area with one on/off switch and one plain sentence each, and no internal codes
- Refunds, credit notes, prices and staff show a short warning before saving
- "Reset to default" restores the starting set after confirmation
- A change applies to all managers of that hotel from their next action, without logging in again; offline devices get it at their next connection
- Reports are not offered as a switch
- Each change is in the audit log

### #18 Let owners switch between their hotels

An owner with several hotels uses one login and moves between them.

**Depends on:** [#13](https://github.com/kamaleshdas1997/hms/issues/13), [#10](https://github.com/kamaleshdas1997/hms/issues/10)

**Done when:**

- An owner of more than one hotel sees a switcher with the current hotel's name
- Everything on screen belongs to the selected hotel only
- An owner of one hotel does not see the switcher
- A hotel the person has no link to cannot be opened by changing the address or request
- Tests cover switching and isolation
- Switching needs internet the first time a hotel is opened on a device, and waiting changes stay with the right hotel

### #19 Set up daily backups with a restore test

Protect hotel data before any real hotel uses the app. ID photo storage joins this once it exists in phase 3.

**Depends on:** [#2](https://github.com/kamaleshdas1997/hms/issues/2)

**Done when:**

- The database is backed up every day, encrypted, and kept for 30 days (assumed)
- A failed backup alerts the super user
- Restore steps are written down, and one restore into a separate database has been done and recorded
- Backup access is limited to the app owner
- The Supabase plan's own backup period has been checked against this, and a separate backup covers any gap

## Phase 2: Setup

### #20 Build the hotel details and settings page

The owner completes the hotel profile. Bills, times and prices read from it.

**Depends on:** [#7](https://github.com/kamaleshdas1997/hms/issues/7), [#8](https://github.com/kamaleshdas1997/hms/issues/8), [#13](https://github.com/kamaleshdas1997/hms/issues/13), [#10](https://github.com/kamaleshdas1997/hms/issues/10)

**Open question:** Whether room prices are quoted before or including GST is still open. Default to before GST, with the hotel setting for including it.

**Done when:**

- The owner can edit name, address, state, GSTIN, website, email, currency, time zone, and check-in and checkout times
- GSTIN format is checked, and is required only when the hotel is marked GST registered
- A hotel can be marked "not GST registered"
- A setting says whether room prices are before GST (default) or include GST
- Defaults are INR and IST
- A manager needs the hotel details permission to edit

### #21 Let the owner set the GST rate of each room

The owner types a GST percentage on each room. There is no shared list: the super user does not set GST. (Changed on 27 December 2026. Before, the super user kept a list of brackets.)

**Depends on:** [#13](https://github.com/kamaleshdas1997/hms/issues/13)

**Done when:**

- The owner can type any rate from 0% to 100%, with up to two decimals, on each room
- The form fills in the usual rate, 5% up to ₹7,500 per room per night and 18% above, until the owner types another
- Changing a room's rate changes new bookings only, never bookings already made or bills already issued
- An accountant has confirmed the usual rates before launch
- Devices keep each room's rate, so offline bookings and bills use it

### #22 Build room types

The owner defines types such as Single, Double or Suite, with a usual price that new rooms start from.

**Depends on:** [#20](https://github.com/kamaleshdas1997/hms/issues/20)

**Done when:**

- The owner can add, rename and hide room types
- A type can hold a default price that new rooms copy
- Names are unique within a hotel
- A type with rooms cannot be removed until its rooms are moved or hidden

### #23 Build the shared price and GST calculation

One tested calculation for price, GST, deductions and net income, used by rooms, bookings, bills and reports.

**Depends on:** [#20](https://github.com/kamaleshdas1997/hms/issues/20), [#21](https://github.com/kamaleshdas1997/hms/issues/21)

**Open question:** Whether room prices are quoted before or including GST is still open. Default to before GST, with the hotel setting for including it.

**Done when:**

- A ₹2,000 room at 5% GST with a 10% deduction gives CGST ₹50, SGST ₹50, guest pays ₹2,100, deduction ₹200 and net income ₹1,800
- Prices before GST and prices including GST both work, following the hotel setting
- Percentage deductions are taken from the room price before GST
- GST is never counted as income
- A hotel that is not GST registered always gets zero GST
- Money is stored without floating point, and one rounding rule is written down and tested
- Tests cover ₹7,500, just above it, and zero
- The same code runs on the device and the server and gives the same result, so bills work offline

### #24 Build rooms with price and GST rate

The owner sets up each room with its number, type, price and GST rate.

**Depends on:** [#22](https://github.com/kamaleshdas1997/hms/issues/22), [#23](https://github.com/kamaleshdas1997/hms/issues/23), [#11](https://github.com/kamaleshdas1997/hms/issues/11)

**Open question:** Whether room prices are quoted before or including GST is still open. Default to before GST, with the hotel setting for including it.

**Done when:**

- A room has a number, type, price per night and GST rate, and can override the hotel's check-in and checkout times
- Room numbers are unique within a hotel
- The app suggests a GST rate from the price, and the owner can type another
- The form shows clearly whether the price is before or including GST
- Rooms can be hidden without losing past bookings
- A manager needs the room and price permission to edit
- Rooms and prices can be read offline, and changing them needs internet (assumed)

### #25 Add several rooms at once by type and count

Let the owner set up a hotel quickly, for example 10 Double rooms numbered 101 to 110.

**Depends on:** [#24](https://github.com/kamaleshdas1997/hms/issues/24)

**Done when:**

- The owner picks a type, count, starting number, price and GST rate
- A preview lists every room before saving, and single rows can be changed
- Duplicate room numbers are pointed out, and nothing is saved until they are fixed
- All rooms are created together or not at all

### #26 Build room deductions and net income per room

The owner adds named deductions, such as commission, to see what a room really earns.

**Depends on:** [#24](https://github.com/kamaleshdas1997/hms/issues/24), [#23](https://github.com/kamaleshdas1997/hms/issues/23)

**Done when:**

- A deduction has a custom name and either a fixed amount or a percentage of the room price
- A room can have several deductions
- The room page shows price, GST, each deduction and net income per night
- The app refuses deductions that total more than the room price
- Deductions can be copied to other rooms

## Phase 3: Daily work

### #27 Create bookings with double-booking protection

Create the booking data, with the overlap rule in the database itself and a saved copy of the prices.

**Depends on:** [#24](https://github.com/kamaleshdas1997/hms/issues/24), [#26](https://github.com/kamaleshdas1997/hms/issues/26), [#23](https://github.com/kamaleshdas1997/hms/issues/23), [#11](https://github.com/kamaleshdas1997/hms/issues/11)

**Done when:**

- The database refuses two active bookings for the same room and overlapping dates, including when both are saved at the same moment
- A guest can check in on the day another guest checks out
- Cancelled and no-show bookings free the room
- Each booking saves its price, deductions and GST rate for each night
- Changing a room's price later does not change existing bookings
- The data allows a stay to move to another room partway
- Two devices can book the same room offline; at sync the first to reach the server keeps it and the other goes to "Needs attention" with free rooms offered
- A booking made offline is marked "not confirmed yet" until it syncs

### #28 Build the booking form

The manager books a room with a main guest, dates and price.

**Depends on:** [#27](https://github.com/kamaleshdas1997/hms/issues/27), [#8](https://github.com/kamaleshdas1997/hms/issues/8)

**Done when:**

- The manager enters guest name, phone and address, room, check-in date and checkout date
- Only rooms free for those dates can be chosen
- The total updates while typing and shows room price, GST and amount to pay
- The charged price can be changed for one booking, and the listed price stays visible
- Bookings can be edited, and changed dates are checked for availability again
- Bookings can be found by guest name, phone or room number
- Creating and editing are in the audit log
- Bookings can be created, edited and searched offline

### #29 Build the booking calendar by room number

Show which rooms are free or taken at a glance.

**Depends on:** [#28](https://github.com/kamaleshdas1997/hms/issues/28)

**Done when:**

- Rooms are rows and dates are columns, and each booking spans its nights
- Colours and labels show booked, checked in, checked out and under repair
- Choosing an empty night opens the booking form with room and date filled in
- Choosing a booking opens it
- The calendar can be filtered by room type and is usable on a phone
- 100 rooms over 30 days loads in under 2 seconds (assumed)
- The calendar works offline and shows when it was last synced

### #30 Add several guests to a booking

Record everyone staying in the room, not only the person who booked.

**Depends on:** [#28](https://github.com/kamaleshdas1997/hms/issues/28)

**Done when:**

- A booking can have one or more guests, each with name, phone and address
- One guest is marked as the main guest and appears on the bill
- Details of a returning guest can be reused from the same hotel only
- Adding, changing and removing guests needs the guest permission
- Guests can be added and changed offline

### #31 Upload ID photos to private storage

Store 1 or 2 ID photos per guest safely.

**Depends on:** [#30](https://github.com/kamaleshdas1997/hms/issues/30), [#12](https://github.com/kamaleshdas1997/hms/issues/12)

**Done when:**

- Each guest can have 1 or 2 ID photos, taken with the phone camera or chosen from files
- Files are encrypted and stored in a private bucket with no public address
- Only image files up to 10 MB are accepted (assumed), and the content is checked as well as the file name
- Location data is removed from photos
- Storage paths separate hotels and cannot be guessed
- A guest consent notice for the DPDP law is shown, and the consent and its time are saved with the guest
- A photo taken offline waits encrypted on the device, uploads at sync, and is then removed from the device

### #32 View ID photos through short-lived, logged links

Let allowed staff see a saved ID photo without leaving it exposed.

**Depends on:** [#31](https://github.com/kamaleshdas1997/hms/issues/31)

**Done when:**

- Viewing needs the "View saved ID photos" permission
- View links expire after 5 minutes (assumed)
- Every view is in the audit log with person, guest and time
- A user of another hotel is refused
- Photos do not appear in lists, and viewing a saved photo needs internet so that every view is logged

### #33 Delete ID photos automatically after a set period

Remove ID photos when they are no longer needed. The plan does not set the period, so it must be decided before this goes live.

**Depends on:** [#31](https://github.com/kamaleshdas1997/hms/issues/31)

**Open question:** How long ID photos are kept is still open, and the plan gives no default.

**Done when:**

- The retention period is a setting, counted from checkout
- Automatic deletion stays off until a period is set, and the super user sees a warning while it is off
- A daily job erases expired photos from storage, not just from lists
- The guest and booking records stay, with a note that the photos were deleted
- Each deletion is in the audit log, and a failed deletion is retried and reported
- Copies in backups are gone once the backup period ends
- Photos still waiting on a device past the period are erased there too

### #34 Record foreign guests and export Form C

Collect what the hotel needs to report foreign guests. The manager files it themselves.

**Depends on:** [#30](https://github.com/kamaleshdas1997/hms/issues/30)

**Done when:**

- Choosing a nationality other than Indian shows passport and visa fields, and they become required
- The required fields are checked against the current official Form C before building
- The manager can export Form C details for one guest or a date range
- Exports are in the audit log
- The app states that it does not file Form C
- Details can be entered offline, and the export needs internet

### #35 Build the payments ledger and balance

Record each payment separately and work out the balance from the entries.

**Depends on:** [#28](https://github.com/kamaleshdas1997/hms/issues/28), [#11](https://github.com/kamaleshdas1997/hms/issues/11)

**Done when:**

- A payment has a date, amount, method (cash, UPI or card) and the person who recorded it
- A booking can be saved with full, partial or no payment
- The balance and the paid, partly paid or unpaid status are always calculated and never typed
- Entries cannot be edited or deleted; a mistake is corrected with a reversing entry
- A payment above the balance asks for confirmation and shows as an advance
- Payments can be recorded offline, and payments from two devices are both kept; a resulting overpayment is flagged

### #36 Record refunds

Record money returned to a guest as its own ledger entry.

**Depends on:** [#35](https://github.com/kamaleshdas1997/hms/issues/35)

**Done when:**

- A refund has a date, amount, method and reason
- It needs the refund permission, which is off for managers by default
- Refunds cannot total more than the amount paid
- The balance updates at once, and the refund is in the audit log
- Refunds can be recorded offline (assumed), and if the synced refunds exceed the amount paid, the owner is alerted

### #37 Build check-in and checkout

Move a booking from booked to checked in to checked out, including early and late cases.

**Depends on:** [#28](https://github.com/kamaleshdas1997/hms/issues/28), [#35](https://github.com/kamaleshdas1997/hms/issues/35)

**Done when:**

- Only valid status changes are possible, and actual times are saved
- A today view lists arrivals, departures and guests staying
- Early checkout frees the remaining nights and lets staff choose how they are charged
- Late checkout can add a charge, and warns if the room is booked next
- Checkout shows the balance and asks for confirmation if money is still due
- Each change is in the audit log
- Check-in and checkout work offline, and the same step done on two devices is applied once

### #38 Extend a stay or change the room

Handle a guest who stays longer or moves to another room.

**Depends on:** [#37](https://github.com/kamaleshdas1997/hms/issues/37)

**Done when:**

- An extension is refused if the room is taken, and other free rooms are offered
- Added nights use the current price unless staff change it, and earlier nights keep their saved price
- A room change keeps the nights already spent in the old room and prices the rest from the new room
- The old room turns dirty after a change once housekeeping exists
- The total and balance update after either change
- Offline extensions and room changes are checked again at sync, and a clash goes to "Needs attention"

### #39 Cancel a booking or mark a no-show

Close a booking that will not happen and settle its money.

**Depends on:** [#28](https://github.com/kamaleshdas1997/hms/issues/28), [#36](https://github.com/kamaleshdas1997/hms/issues/36)

**Done when:**

- A booking can be cancelled with a reason, or marked no-show after the check-in date
- Both free the room at once
- Staff can keep part of the money as a charge, and refund the rest if they have the refund permission
- The booking stays in the records with its status
- Both need the cancel permission and are in the audit log
- Cancelling offline while another device checks the guest in goes to "Needs attention"

### #40 Track clean, dirty and under-repair rooms

Show staff which rooms are ready.

**Depends on:** [#37](https://github.com/kamaleshdas1997/hms/issues/37), [#29](https://github.com/kamaleshdas1997/hms/issues/29)

**Done when:**

- A room turns dirty automatically at checkout
- Staff can mark a room clean, dirty or under repair, with a note and expected end date for repairs
- A room under repair cannot be booked for those dates
- Marking a room under repair lists any bookings it affects
- Check-in to a dirty room shows a warning
- Room status can be changed offline, and the latest change wins

### #41 Create bills with the GST tick box

Create the bill for a stay, with GST ticked by default and removable for that bill only.

**Depends on:** [#37](https://github.com/kamaleshdas1997/hms/issues/37), [#23](https://github.com/kamaleshdas1997/hms/issues/23)

**Open question:** Whether room prices are quoted before or including GST is still open. Default to before GST, with the hotel setting for including it.

**Done when:**

- The bill starts from the prices, extra charges and GST rates saved on the booking
- GST is ticked by default, and unticking needs the permission and a reason
- The bill and the audit log keep who unticked it, when and why
- The page reminds staff that unticking does not remove a legal duty to pay GST
- If the charged price crosses ₹7,500 a night, the bill warns and suggests the matching rate
- A hotel marked not GST registered has no GST box and never charges GST
- Payments and the balance show on the bill
- Bills can be prepared offline with the prices and GST rates on the device
- Two devices cannot both keep an active bill for the same stay; the second is flagged at sync

### #42 Number bills safely while offline

Let a device issue a final bill offline without two devices ever using the same number. GST invoice rules allow several number series, so each device has its own.

**Depends on:** [#41](https://github.com/kamaleshdas1997/hms/issues/41), [#12](https://github.com/kamaleshdas1997/hms/issues/12), [#11](https://github.com/kamaleshdas1997/hms/issues/11)

**Done when:**

- Each registered device gets its own series prefix from the server, unique within the hotel and never reused
- Numbers run in order within a series, restart each financial year on 1 April, and fit in 16 characters
- Two devices issuing bills offline at the same time never produce the same number
- The device keeps its last number safely, and the server refuses a repeat
- If a device's data is lost or cleared, it gets a new series
- The financial year is chosen from the bill date, and a wrong device clock is detected and warned about
- An offline bill is final once issued; at sync the server checks the GST and flags a difference for a credit note instead of changing the bill
- An accountant has confirmed the use of one series per device

### #43 Issue numbered bills and produce a PDF

Finalise the bill with a serial number and a PDF to print or share.

**Depends on:** [#41](https://github.com/kamaleshdas1997/hms/issues/41), [#42](https://github.com/kamaleshdas1997/hms/issues/42)

**Done when:**

- An issued bill shows the hotel's GSTIN, guest details, SAC 996311, taxable value, CGST and SGST
- The bill takes its number from the device's own series
- Issuing, viewing and printing a bill work offline
- An issued bill cannot be edited
- The PDF opens and prints on phone and desktop, and shows the ₹ sign correctly
- A hotel that is not GST registered gets a bill without GST fields
- An accountant has checked a sample bill before launch

### #44 Cancel a bill with a credit note

Correct an issued bill without changing it.

**Depends on:** [#43](https://github.com/kamaleshdas1997/hms/issues/43), [#36](https://github.com/kamaleshdas1997/hms/issues/36)

**Done when:**

- A credit note points to the original bill, has its own serial number and a reason
- It can cover the full bill or part of it, and never more than the bill
- It needs the credit note permission, which is off for managers by default
- After a full credit note, a corrected bill can be issued
- A credit note has its own PDF and is in the audit log
- Issuing a credit note needs internet, so that credit notes keep one number series per hotel (assumed)

## Phase 4: Reports

### #45 Build report totals and date ranges

Define each figure once and calculate it for any period, so that all reports agree.

**Depends on:** [#43](https://github.com/kamaleshdas1997/hms/issues/43), [#44](https://github.com/kamaleshdas1997/hms/issues/44), [#38](https://github.com/kamaleshdas1997/hms/issues/38), [#39](https://github.com/kamaleshdas1997/hms/issues/39)

**Done when:**

- Daily, weekly, monthly, yearly and custom ranges work in the hotel's time zone
- Written definitions cover revenue, deductions, net income, occupancy and pending dues
- Revenue belongs to the night stayed, and money received is shown separately by payment date
- GST is never counted as income
- Totals use the prices saved on bookings and match a hand-calculated sample
- Only the owner can request report data, and managers are refused on the server
- Totals come from synced data on the server, and changes still waiting on other devices are not included

### #46 Build the owner's report screens

Show the owner how the hotel is doing.

**Depends on:** [#45](https://github.com/kamaleshdas1997/hms/issues/45), [#8](https://github.com/kamaleshdas1997/hms/issues/8)

**Done when:**

- The owner can pick daily, weekly, monthly, yearly or a custom range
- The report shows revenue, deductions, net income, occupancy, payments by method and pending dues
- Figures can be broken down by room and room type
- Each figure opens the bookings behind it
- An empty period shows a clear message
- One year of data for 100 rooms loads in under 3 seconds (assumed)
- The last opened report can be seen offline with its date and time (assumed)
- The report shows when any registered device has not synced recently

### #47 Build the GST summary

Give the owner and accountant the GST figures for a period.

**Depends on:** [#45](https://github.com/kamaleshdas1997/hms/issues/45)

**Done when:**

- Taxable value, CGST and SGST are shown by rate for the chosen period
- Credit notes are subtracted and also listed separately
- Bills with GST unticked are listed with reason and person
- Totals match the bills issued in the period
- The page says it is a summary and not a filed return
- Bills are listed by device series, with missing or late numbers pointed out

### #48 Record expenses and show profit

Let the owner record running costs, so that reports show real profit.

**Depends on:** [#46](https://github.com/kamaleshdas1997/hms/issues/46)

**Done when:**

- The owner can add, correct and hide expenses with date, category, amount and note
- Categories can be added and renamed
- Reports show profit as net income minus expenses for the period
- Only the owner can see expenses

### #49 Export reports to CSV

Let the owner take the figures to a spreadsheet or accountant.

**Depends on:** [#46](https://github.com/kamaleshdas1997/hms/issues/46), [#47](https://github.com/kamaleshdas1997/hms/issues/47), [#48](https://github.com/kamaleshdas1997/hms/issues/48)

**Done when:**

- Reports, the GST summary and expenses can be exported for the chosen range
- Exported totals match the screen
- Files open correctly in Excel, including ₹ and Indian names
- Text that a spreadsheet could run as a formula is made safe
- Only the owner can export, and exports are in the audit log

## Phase 5: Business

### #50 Manage subscription plans and invoices

Let the super user manage plans and keep subscription invoices, ready for a payment gateway later. Payment integration itself is out of scope.

**Depends on:** [#13](https://github.com/kamaleshdas1997/hms/issues/13)

**Open question:** Plan pricing is still open. Build with the placeholder plans and prices, kept as editable data.

**Done when:**

- The super user can edit a plan's price, room limit, staff limit, report history and features without code
- A hotel's plan can be changed, with start and end dates and a history of changes
- Enterprise hotels can have their own limits and price
- A price change does not alter past invoices
- Invoice records hold hotel, plan, period, amount and status, and can be marked paid by hand
- The tables have room for a gateway's reference, so adding one needs no reshaping

### #51 Enforce plan limits

Apply the room, staff, report history and export limits of each plan.

**Depends on:** [#50](https://github.com/kamaleshdas1997/hms/issues/50), [#25](https://github.com/kamaleshdas1997/hms/issues/25), [#16](https://github.com/kamaleshdas1997/hms/issues/16), [#46](https://github.com/kamaleshdas1997/hms/issues/46), [#49](https://github.com/kamaleshdas1997/hms/issues/49)

**Open question:** Plan pricing is still open. Build with the placeholder plans and prices, kept as editable data.

**Done when:**

- Adding a room or staff member above the limit is refused with a clear message, including bulk add
- Report history follows the plan: 3 months, 1 year or full
- CSV export is available from the Growth plan up
- Limits are checked on the server
- Moving to a smaller plan deletes nothing; it only blocks adding more
- The owner sees current use against the limits
- Limits are also applied when offline changes sync, without losing the changes

### #52 Handle trial end, grace period and read-only mode

Decide what a hotel can do after its plan ends.

**Depends on:** [#50](https://github.com/kamaleshdas1997/hms/issues/50), [#12](https://github.com/kamaleshdas1997/hms/issues/12)

**Open question:** Plan pricing is still open. Build with the placeholder plans and prices, kept as editable data.

**Done when:**

- A trial ends after 14 days
- The owner sees reminders 7, 3 and 1 days before the end (assumed)
- After expiry there is a grace period of 7 days (assumed, configurable), then the hotel becomes read-only
- In read-only mode people can view and export what their plan allows, but not add or change
- Guests already checked in can still be checked out and billed in read-only mode (assumed)
- Renewing restores full use at once
- The plan end date is stored on the device, so read-only mode also starts offline

### #53 Build the audit log screen

Show the recorded history to the owner, on plans that include it, and to the super user.

**Depends on:** [#6](https://github.com/kamaleshdas1997/hms/issues/6), [#50](https://github.com/kamaleshdas1997/hms/issues/50), [#8](https://github.com/kamaleshdas1997/hms/issues/8)

**Open question:** Plan pricing is still open. Build with the placeholder plans and prices, kept as editable data.

**Done when:**

- The owner sees entries of their own hotel only
- Entries can be filtered by person, action and date
- Entries read as plain sentences, with before and after values where they apply
- Super user access to the hotel is clearly marked
- The screen is available on Pro as the plan states, and on Enterprise (assumed)

### #54 Add optional two-step login

Let any user protect their account with a code from an authenticator app, using the two-step login in Supabase Auth.

**Depends on:** [#5](https://github.com/kamaleshdas1997/hms/issues/5)

**Done when:**

- A user can switch it on by scanning a code and confirming one login code
- One-time recovery codes are shown once and stored hashed
- Switching it off needs the password and a current code
- A lost device can be reset by the super user for owners and by the owner for managers, and this is logged
- Wrong codes count towards the lockout
- The code is asked for at online login, and offline unlock keeps using the PIN

### #55 Harden security and check launch readiness

Final checks before a real hotel puts guest data in the app.

**Depends on:** [#32](https://github.com/kamaleshdas1997/hms/issues/32), [#33](https://github.com/kamaleshdas1997/hms/issues/33), [#49](https://github.com/kamaleshdas1997/hms/issues/49), [#34](https://github.com/kamaleshdas1997/hms/issues/34), [#40](https://github.com/kamaleshdas1997/hms/issues/40), [#18](https://github.com/kamaleshdas1997/hms/issues/18), [#14](https://github.com/kamaleshdas1997/hms/issues/14), [#15](https://github.com/kamaleshdas1997/hms/issues/15), [#17](https://github.com/kamaleshdas1997/hms/issues/17), [#19](https://github.com/kamaleshdas1997/hms/issues/19), [#51](https://github.com/kamaleshdas1997/hms/issues/51), [#52](https://github.com/kamaleshdas1997/hms/issues/52), [#53](https://github.com/kamaleshdas1997/hms/issues/53), [#54](https://github.com/kamaleshdas1997/hms/issues/54)

**Done when:**

- Every page and API is tested for access by the wrong role and the wrong hotel
- Security headers, rate limits and dependency checks are in place
- Errors are reported without guest details or ID photos in the logs
- A restore from backup, including ID photo storage, has been tested again
- A full stay works from onboarding to booking, checkout, bill and report in an automated test
- An accountant has confirmed the GST rates and bill format
- The privacy notice and ID retention period are final
- An automated test runs a full stay offline on two devices, syncs both, and checks bookings, payments, bills and totals
- Offline use has been tested on a real Android phone, iPhone and front desk PC

### #64 Run Prisma migrations safely in GitHub Actions

Apply database changes to Supabase from the deploy workflow, with a rehearsal and a backup first. Prisma stays the only migration tool.

**Depends on:** #2

**Done when:**

- A pull request fails when the Prisma schema and the migrations do not match
- The deploy lists the migrations it will apply before a person approves production
- Migrations are applied to a staging database first when one is set up, and the run says clearly when it is not
- A backup is taken before production migrations, and a failed backup stops the deploy
- Backups are kept in private storage, never as a GitHub artifact, and old ones are erased
- If a migration fails, the app is not deployed

### #65 Check a release before it goes live and roll back by itself

Upload a new version without making it live, check it, then promote it. If it fails once live, the version before it is restored without anyone's help. The rehearsal on a real project stays in #57.

**Depends on:** #57

**Done when:**

- A new version is checked at its own address before any hotel sees it
- A version that fails that check is never made live
- If the check fails after going live, the version that was live before is restored and checked
- A deploy works again after a rollback, with no step by hand
- The checks confirm that the new version is the one answering
- A failed deploy opens a GitHub issue that says what happened
- The scripts that decide this have tests

### #66 Remove N+1 queries and cache shared settings

One question to the database for a list, not one per row. Cache only data that is the same for every hotel.

**Depends on:** #24, #50, #54

**Done when:**

- The Plans page, adding many rooms and copying deductions use the same number of queries however long the list is
- Two-step login status is read for everyone at once when the database can show it
- Tests fail if one of these goes back to a query per row
- Plan definitions are cached, and an edit shows at once
- Bookings, payments, bills, guests, reports and permissions are never cached on the server
- The rule is written in CLAUDE.md

### #67 Share rate limits between copies of the app

Count requests in the database, so a limit holds however many copies of the app run.

**Depends on:** #5, #10, #49

**Done when:**

- Login, password reset and code attempts are limited per address across copies of the app
- Sync is limited per person and device, and exports per person
- Addresses are stored only as hashes, and old counts are erased
- A refused device keeps its changes and waits as long as the server asks
- If the counter cannot be reached, people can still work, and the limit in memory still applies

### #68 Show skeleton placeholders while pages load

Grey shapes in the layout of the page that is coming, instead of a line of text.

**Depends on:** #8

**Done when:**

- Admin, hotel, account and front desk pages show a skeleton while they load
- Lists, forms and the calendar each have a fitting shape
- Screen readers hear one short loading message and not the shapes
- The movement stops for people who ask their device for less motion
