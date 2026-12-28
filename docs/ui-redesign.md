# UI redesign with shadcn/ui and Tailwind

Plan only. Nothing here is built yet. Behaviour does not change: the offline data layer, permissions, GST logic, server actions and queries stay as they are. Only components, layout and wording move.

Task ids here (U1 to U28) are GitHub issues #73 to #100, in order: U1 is #73. They are listed as Phase 6 in `docs/task-flow.md`.

## Starting point

- Tailwind 4 is in, with design tokens in `src/app/globals.css` and 11 hand-made components in `src/components/ui`.
- shadcn/ui is not in: no `components.json`, no Radix, no icons.
- `desk.css` (135 lines) and bare-element rules in `globals.css` still style most pages.
- The offline screens are hidden behind `NEXT_PUBLIC_SHOW_OFFLINE`. They stay hidden.

## Principles

1. **One screen, one job.** Each page has one main action, in the same place on every page.
2. **Phone first.** The front desk is used on a phone at the counter. Design at 360 px, then widen.
3. **Say what happens next.** Empty states, success toasts and inline errors that name the fix.
4. **Fewer words, plain words.** No internal codes. Money always in ₹ with Indian grouping.
5. **Keep what is accessible today.** Visible focus ring, 44 px touch targets, 3:1 field outlines, labels on every field, one short loading message for screen readers, reduced motion respected.
6. **Same pattern everywhere.** List page = search + filter + table (cards on a phone) + "Add" button. Create and edit = a sheet (side panel) on desktop, a full screen on a phone. Danger actions = confirm dialog.

## Look

- Neutral black and white, shadcn's neutral theme: white background, near-black text and primary buttons, grey borders and muted text. Red is kept for destructive actions. The green accent goes. Use shadcn's variables: `--primary`, `--background`, `--foreground`, `--muted`, `--border`, `--ring`, `--destructive`, `--radius`.
- Inter font, as now. Page title 24 px, section title 18 px, body 14–16 px, numbers tabular.
- Because the base is neutral, status badges carry the colour (green, amber, red, grey), and always a word: Booked, Checked in, Checked out, Cancelled, Paid, Part paid, Unpaid, Dirty, Clean, Under repair.
- Dark mode: later, not in this pass. Keeping to shadcn's variables means it can be added without touching pages.

## Shared building blocks

| Block | Built from | Used by |
|---|---|---|
| App shell: sidebar, top bar, user menu, hotel switcher | `sidebar`, `sheet`, `dropdown-menu` | every logged-in page |
| Page header: title, short help line, main action | own component | every page |
| Data table with search, filter, empty and loading states; cards on phones | `table`, `input`, `select`, `skeleton` | lists |
| Form field: label, control, hint, error | `label`, `input`, `select`, `textarea`, `switch`, `checkbox` | every form |
| Side sheet for create and edit | `sheet`, `drawer` on phones | rooms, managers, plans, expenses |
| Confirm dialog | `alert-dialog` | cancel, refund, remove, suspend |
| Toasts | `sonner` | "Saved", "Refunded", "Bill issued" |
| Status badge | `badge` | bookings, payments, rooms, hotels |
| Stat card | `card` | home, overview, reports |
| Date and range picker | `calendar`, `popover` | bookings, reports, expenses |
| Money input and display | own, on `input` | prices, payments, expenses |

## Page by page

### Sign-in pages (all roles)

| Page | Design |
|---|---|
| `/login` | One centred card: email, password, "Forgot password?", one Log in button. The same message for a wrong email and a wrong password. Two-step code appears as a second step in the same card. |
| `/forgot-password`, `/reset-password` | Same card. The reset page shows a password-strength hint and never says whether an email has an account. |
| `/change-password` (first login) | A short card that says why ("Set your own password to continue"), with the strength rule beside the field. |
| `/account/security` | Two-step login as a three-step card: scan the code, enter a code, save recovery codes. Recovery codes get a Copy and a Download button. Turning it off needs password and code in a dialog. |
| `/offline` | A friendly "You are offline" page with a Retry button. Kept, but not shown while offline is hidden. |

### Super user

| Page | Design |
|---|---|
| `/admin/hotels` | Table: hotel, owner, plan, status badge, rooms, last active. Search and a status filter. A row menu: Open for support, Suspend or Reactivate, Photo retention. Suspend and "open for support" use dialogs, and support asks for a reason. |
| `/admin/hotels/new` | A two-step form in a sheet: hotel and owner (or pick an existing owner), then plan. The temporary password appears once in a dialog with Copy and a "I have saved it" button. |
| `/admin/permissions` | Two columns, Owner and Manager defaults, with switches grouped by area. Reports shown as locked. A save bar appears only when something changed. |
| `/admin/plans` | Plans as cards: price, room limit, staff limit, report history, features. Edit in a sheet. Invoices table below with a Mark paid action. |

### Hotel owner and manager

| Page | Design |
|---|---|
| `/hotel` (Home) | Replaces the "not built yet" text. Role-aware stat cards: today's arrivals, departures, rooms ready, dues. Owner also sees today's revenue. Quick actions: New booking, Today, Calendar. |
| `/hotel/rooms` | One page for rooms and types. Table: room number, type, price, GST %, status, with search, a type filter and a Show hidden toggle. **Add rooms** opens a sheet with two tabs: One room, and Several rooms (count + first number, or a typed list). **Room types** is a tab beside the list. Room details open in a sheet. |
| `/hotel/rooms/[id]` | Becomes the room sheet: details, price with GST %, check-in and checkout overrides, deductions, and a "what this room earns per night" summary. Hide or show at the foot. |
| `/hotel/settings` | Sectioned page with a sticky save bar: Hotel, Address, GST (registered switch and GSTIN), Times and currency. The GSTIN field appears only when GST registered is on. |
| `/hotel/managers` | Table of managers with a row menu to remove. **Add manager** sheet. The temporary password dialog as above. Two-step reset in the row menu. |
| `/hotel/permissions` | Switch list by area, each with one plain sentence. Warnings appear in a confirm dialog before saving risky ones. Reports are not offered. "Reset to default" with a confirm. |
| `/hotel/plan` | Plan card with the end date, and meters for rooms, staff and report history against limits. A banner in the last 7 days of a trial. |
| `/hotel/history` | Table of the audit log: time, person, a plain sentence. Filters for person, action and date range. Rows open to show before and after. |
| `/hotel/devices`, `/hotel/review` | Hidden while offline is hidden. Restyled on the shared table and dialogs so they come back clean. |

### Front desk (`/desk`)

The tabs stay (Overview, Today, Room status, Calendar, Bookings, Reports) but become a proper tab bar at the top on desktop and a bottom bar on phones. The page keeps one URL with a hash, as now.

| Screen | Design |
|---|---|
| Overview | Four stat cards: arrivals, departures, in house, dues. A "Needs attention" list for refused changes, in an alert. Two big buttons: New booking and Today. |
| Today | Three lists, Arrivals, In house and Departures, each row a card with guest, room, balance and **one** button: Check in, Check out, or Take payment. |
| Room status | Grid of room tiles coloured by status (Clean, Dirty, Under repair) with a word on each. Tap a tile for a menu to change status, with a note and end date for repairs. |
| Calendar | Rooms as rows, dates as columns, bookings as bars with status colours and a legend. Sticky room and date headers. Tap an empty night to start a booking with room and date filled in. Type filter and date jump. On a phone, a day view with a swipe between days. |
| Bookings list | Search by guest, phone or room. Filters: status, date range. Rows show guest, room, dates, total, balance badge. **New booking** opens a sheet. |
| New or edit booking | A stepper in a sheet: Guest, Stay (room and date range, only free rooms), Price (live total with GST), Payment. A summary column stays visible. |
| Booking details | Header: guest, dates, status badge, balance due. Left: stay, guests (add, ID photos, Form C for foreign guests). Right: summary with payments. Tabs below: Payments, Bill, History. Cancel is a red button that opens a confirm dialog. |
| Payments | Add payment as a short form (amount, method as segmented control, date). Ledger table. Refund and reversal are secondary actions in a dialog. |
| Stay changes | Extend and Change room as two dialogs that show free rooms and the price difference before saving. |
| Bill | The **GST bill** checkbox at the top of the bill card, a bill preview as a table, Issue bill with a confirm dialog, then PDF Download and Print buttons. Credit note in a dialog. |
| Reports (owner) | One toolbar: period (Day, Week, Month, Year, Custom) with arrows, and a report picker (Summary, GST, Expenses). Headline cards (Revenue, Net income, Occupancy, Dues), charts (revenue and occupancy over time, payments by method), then a table. Each figure opens the bookings behind it in a sheet. |
| Expenses (owner) | Table with month filter, Add expense in a sheet, categories as a managed list. Profit shown as a card above. |

## Tasks

Each task is a pull request. It is done when lint, type check, vitest and the Playwright run for its pages pass, and screenshots (`e2e/screens.spec.ts`) have been reviewed at 360 px and 1280 px.

### Phase A: Base (needs nothing)

- **U1** Add shadcn/ui: `components.json`, `cn` helper, variable mapping to the current tokens, `lucide-react`, `sonner`. *Done when:* the app builds and looks the same.
- **U2** Move the 11 existing components onto shadcn (Button, Card, Badge, Field, Alert, Switch, Table, Tabs, Skeleton). Keep the old export names as wrappers. *Done when:* no page imports a removed file.
- **U3** Add the new blocks: page header, data table, side sheet, confirm dialog, money input, date-range picker, stat card, status badge. Each with a unit or e2e check.

### Phase B: Shell (needs U2, U3)

- **U4** New app shell: shadcn sidebar, top bar with the user menu and hotel switcher, phone bottom bar. Moves "Change password", "Two-step login" and "Log out" into the user menu.
- **U5** Toasts for success and a standard inline error. Replace the "Saved." text in forms.
- **U6** Sign-in pages: login, forgot, reset, change password, account security.

### Phase C: Front desk (needs U3, U4)

- **U7** Front desk frame: tab bar, Overview, Needs attention.
- **U8** Today and Room status.
- **U9** Calendar, with a phone day view.
- **U10** Bookings list and the new-or-edit booking stepper.
- **U11** Booking details: header, guests, ID photos, Form C.
- **U12** Payments, refunds, stay changes, cancel dialogs.
- **U13** Bill panel: GST bill checkbox, preview, issue, PDF, credit note.

### Phase D: Owner pages (needs U3, U4)

- **U14** Rooms and room types as one page, with the add and edit sheets and bulk add.
- **U15** Hotel details with the sticky save bar.
- **U16** Managers and Manager permissions.
- **U17** Reports toolbar, headline cards, figures table, GST view.
- **U18** Expenses and profit.
- **U19** Plan and use, History of changes.
- **U20** Hotel Home with role-aware stat cards and quick actions.

### Phase E: Super user (needs U3, U4)

- **U21** Hotels list, suspend, support access, photo retention.
- **U22** Add a hotel and the one-time password dialog.
- **U23** Default permissions and Plans and invoices.

### Phase F: Finish (needs all of the above)

- **U24** Remove `desk.css`, the old kit files, the bare-element rules and the old class names. Turn on Tailwind's own reset.
- **U25** Update the Playwright tests to the new roles and labels, and refresh the screenshot review.
- **U26** Accessibility and phone pass: keyboard path through the front desk, focus order in sheets and dialogs, 360 px checks, reduced motion.
- **U27** Charts on reports: revenue and occupancy over time, payments by method, with a table beneath each. Needs U17. (Moved up from optional.)
- **U28** Dark mode. Later, after this plan ships.

### Order and size

Phase A first, then B. After that C, D and E can run side by side. C matters most: it is where the daily users spend their time.

| Phase | Tasks | Size |
|---|---|---|
| A Base | U1–U3 | small |
| B Shell | U4–U6 | medium |
| C Front desk | U7–U13 | large |
| D Owner | U14–U20 | medium |
| E Super user | U21–U23 | small |
| F Finish | U24–U26 | medium |

## Risks

- **Front desk screens are big.** `bookings.tsx` is 513 lines and `reports.tsx` 352. Splitting them into smaller files is part of U10 and U17, and is the main time cost.
- **Playwright selectors break** when roles and labels change. U25 covers it, but each PR should fix its own pages.
- **Offline tests** depend on the hidden pieces. They stay behind `NEXT_PUBLIC_SHOW_OFFLINE`.
- **Charts add a dependency** (Recharts, through shadcn's `chart`). They must have a table beside them, so the figures stay readable without the chart.
- **The look can drift** between pages if blocks are skipped. The shared blocks in U3 are the guard.

## Decisions

1. Look: neutral black and white (shadcn neutral theme).
2. Dark mode: later (U28).
3. Reports: cards, charts and tables (U27).
4. Reference screens in Stitch: not needed. Build from this plan.
