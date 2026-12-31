# Task flow

Complete the tasks from top to bottom. A task can start once every task after "needs" is ticked, so some can run side by side.

**When a task is complete, change its `[ ]` to `[x]` here, in the same pull request that finishes it.** A task is complete only when every "done when" item in the [task list](tasks.md) is met and its tests pass. If a finished task is reopened, untick it.

## Phase 1: Foundation

- [x] [#1](https://github.com/kamaleshdas1997/hms/issues/1) Set up the React (Next.js), Prisma and Supabase project
- [x] [#2](https://github.com/kamaleshdas1997/hms/issues/2) Create the core data model with hotel isolation (needs #1)
- [ ] [#57](https://github.com/kamaleshdas1997/hms/issues/57) Set up deployment and rollback in GitHub Actions (needs #1, #2)
- [x] [#64](https://github.com/kamaleshdas1997/hms/issues/64) Run Prisma migrations safely in GitHub Actions (needs #2)
- [x] [#65](https://github.com/kamaleshdas1997/hms/issues/65) Check a release before it goes live and roll back by itself (needs #57)
- [x] [#3](https://github.com/kamaleshdas1997/hms/issues/3) Build login, logout and session timeout (needs #2)
- [x] [#4](https://github.com/kamaleshdas1997/hms/issues/4) Force a password change at first login (needs #3)
- [x] [#5](https://github.com/kamaleshdas1997/hms/issues/5) Add password reset by email and login lockout (needs #3)
- [x] [#6](https://github.com/kamaleshdas1997/hms/issues/6) Record an audit log from the start (needs #2)
- [x] [#7](https://github.com/kamaleshdas1997/hms/issues/7) Build the permission catalog and server checks (needs #3, #6)
- [x] [#8](https://github.com/kamaleshdas1997/hms/issues/8) Build the responsive React app layout, installable as a PWA (needs #3, #7)
- [x] [#9](https://github.com/kamaleshdas1997/hms/issues/9) Open and run the app offline from data on the device (needs #7, #8)
- [x] [#10](https://github.com/kamaleshdas1997/hms/issues/10) Sync changes when the internet returns (needs #9, #6)
- [x] [#11](https://github.com/kamaleshdas1997/hms/issues/11) Handle conflicts between devices (needs #10)
- [x] [#12](https://github.com/kamaleshdas1997/hms/issues/12) Secure offline access on each device (needs #5, #10)
- [x] [#13](https://github.com/kamaleshdas1997/hms/issues/13) Let the super user onboard a hotel (needs #4, #7, #8)
- [x] [#14](https://github.com/kamaleshdas1997/hms/issues/14) Let the super user suspend and open a hotel (needs #13)
- [x] [#15](https://github.com/kamaleshdas1997/hms/issues/15) Let the super user manage default permissions (needs #7, #8)
- [x] [#16](https://github.com/kamaleshdas1997/hms/issues/16) Let the owner add and remove managers (needs #4, #7, #8)
- [x] [#17](https://github.com/kamaleshdas1997/hms/issues/17) Build the Manager permissions page for owners (needs #7, #8)
- [x] [#18](https://github.com/kamaleshdas1997/hms/issues/18) Let owners switch between their hotels (needs #13, #10)
- [ ] [#19](https://github.com/kamaleshdas1997/hms/issues/19) Set up daily backups with a restore test (needs #2)

## Phase 2: Setup

- [x] [#20](https://github.com/kamaleshdas1997/hms/issues/20) Build the hotel details and settings page (needs #7, #8, #13, #10)
- [ ] [#21](https://github.com/kamaleshdas1997/hms/issues/21) Let the owner set the GST rate of each room (needs #13)
- [x] [#22](https://github.com/kamaleshdas1997/hms/issues/22) Build room types (needs #20)
- [x] [#23](https://github.com/kamaleshdas1997/hms/issues/23) Build the shared price and GST calculation (needs #20, #21)
- [x] [#24](https://github.com/kamaleshdas1997/hms/issues/24) Build rooms with price and GST rate (needs #22, #23, #11)
- [x] [#25](https://github.com/kamaleshdas1997/hms/issues/25) Add several rooms at once by type and count (needs #24)
- [x] [#26](https://github.com/kamaleshdas1997/hms/issues/26) Build room deductions and net income per room (needs #24, #23)

## Phase 3: Daily work

- [x] [#27](https://github.com/kamaleshdas1997/hms/issues/27) Create bookings with double-booking protection (needs #24, #26, #23, #11)
- [x] [#28](https://github.com/kamaleshdas1997/hms/issues/28) Build the booking form (needs #27, #8)
- [x] [#29](https://github.com/kamaleshdas1997/hms/issues/29) Build the booking calendar by room number (needs #28)
- [x] [#30](https://github.com/kamaleshdas1997/hms/issues/30) Add several guests to a booking (needs #28)
- [ ] [#31](https://github.com/kamaleshdas1997/hms/issues/31) Upload ID photos to private storage (needs #30, #12)
- [ ] [#32](https://github.com/kamaleshdas1997/hms/issues/32) View ID photos through short-lived, logged links (needs #31)
- [ ] [#33](https://github.com/kamaleshdas1997/hms/issues/33) Delete ID photos automatically after a set period (needs #31)
- [ ] [#34](https://github.com/kamaleshdas1997/hms/issues/34) Record foreign guests and export Form C (needs #30)
- [x] [#35](https://github.com/kamaleshdas1997/hms/issues/35) Build the payments ledger and balance (needs #28, #11)
- [x] [#36](https://github.com/kamaleshdas1997/hms/issues/36) Record refunds (needs #35)
- [x] [#37](https://github.com/kamaleshdas1997/hms/issues/37) Build check-in and checkout (needs #28, #35)
- [x] [#38](https://github.com/kamaleshdas1997/hms/issues/38) Extend a stay or change the room (needs #37)
- [x] [#39](https://github.com/kamaleshdas1997/hms/issues/39) Cancel a booking or mark a no-show (needs #28, #36)
- [x] [#40](https://github.com/kamaleshdas1997/hms/issues/40) Track clean, dirty and under-repair rooms (needs #37, #29)
- [x] [#41](https://github.com/kamaleshdas1997/hms/issues/41) Create bills with the GST tick box (needs #37, #23)
- [ ] [#42](https://github.com/kamaleshdas1997/hms/issues/42) Number bills safely while offline (needs #41, #12, #11)
- [ ] [#43](https://github.com/kamaleshdas1997/hms/issues/43) Issue numbered bills and produce a PDF (needs #41, #42)
- [x] [#44](https://github.com/kamaleshdas1997/hms/issues/44) Cancel a bill with a credit note (needs #43, #36)

## Phase 4: Reports

- [x] [#45](https://github.com/kamaleshdas1997/hms/issues/45) Build report totals and date ranges (needs #43, #44, #38, #39)
- [x] [#46](https://github.com/kamaleshdas1997/hms/issues/46) Build the owner's report screens (needs #45, #8)
- [x] [#47](https://github.com/kamaleshdas1997/hms/issues/47) Build the GST summary (needs #45)
- [x] [#48](https://github.com/kamaleshdas1997/hms/issues/48) Record expenses and show profit (needs #46)
- [ ] [#49](https://github.com/kamaleshdas1997/hms/issues/49) Export reports to CSV (needs #46, #47, #48)

## Phase 5: Business

- [x] [#50](https://github.com/kamaleshdas1997/hms/issues/50) Manage subscription plans and invoices (needs #13)
- [x] [#51](https://github.com/kamaleshdas1997/hms/issues/51) Enforce plan limits (needs #50, #25, #16, #46, #49)
- [x] [#52](https://github.com/kamaleshdas1997/hms/issues/52) Handle trial end, grace period and read-only mode (needs #50, #12)
- [x] [#53](https://github.com/kamaleshdas1997/hms/issues/53) Build the audit log screen (needs #6, #50, #8)
- [x] [#54](https://github.com/kamaleshdas1997/hms/issues/54) Add optional two-step login (needs #5)
- [ ] [#55](https://github.com/kamaleshdas1997/hms/issues/55) Harden security and check launch readiness (needs #32, #33, #49, #34, #40, #18, #14, #15, #17, #19, #51, #52, #53, #54)
- [x] [#66](https://github.com/kamaleshdas1997/hms/issues/66) Remove N+1 queries and cache shared settings (needs #24, #50, #54)
- [x] [#67](https://github.com/kamaleshdas1997/hms/issues/67) Share rate limits between copies of the app (needs #5, #10, #49)
- [x] [#68](https://github.com/kamaleshdas1997/hms/issues/68) Show skeleton placeholders while pages load (needs #8)

## Phase 6: UI redesign (shadcn/ui and Tailwind)

The plan is in [ui-redesign.md](ui-redesign.md). Task names U1 to U28 are the plan's; the numbers are the GitHub issues.

- [x] [#73](https://github.com/kamaleshdas1997/hms/issues/73) Add shadcn/ui on the neutral black and white theme
- [ ] [#74](https://github.com/kamaleshdas1997/hms/issues/74) Move the existing UI kit onto shadcn components (needs #73)
- [ ] [#75](https://github.com/kamaleshdas1997/hms/issues/75) Build the shared UI blocks (needs #74)
- [ ] [#76](https://github.com/kamaleshdas1997/hms/issues/76) Build the new app shell (needs #75)
- [x] [#77](https://github.com/kamaleshdas1997/hms/issues/77) Add toasts and one standard form error (needs #75)
- [x] [#78](https://github.com/kamaleshdas1997/hms/issues/78) Redesign the sign-in pages (needs #76, #77)
- [x] [#79](https://github.com/kamaleshdas1997/hms/issues/79) Redesign the front desk frame and Overview (needs #76)
- [x] [#80](https://github.com/kamaleshdas1997/hms/issues/80) Redesign Today and Room status (needs #79)
- [x] [#81](https://github.com/kamaleshdas1997/hms/issues/81) Redesign the booking calendar (needs #79)
- [x] [#82](https://github.com/kamaleshdas1997/hms/issues/82) Redesign the bookings list and booking form (needs #79)
- [ ] [#83](https://github.com/kamaleshdas1997/hms/issues/83) Redesign booking details, guests and ID photos (needs #82)
- [x] [#84](https://github.com/kamaleshdas1997/hms/issues/84) Redesign payments, refunds and stay changes (needs #83)
- [x] [#85](https://github.com/kamaleshdas1997/hms/issues/85) Redesign the bill panel (needs #83)
- [x] [#86](https://github.com/kamaleshdas1997/hms/issues/86) Rooms and room types on one redesigned page (needs #75, #76)
- [x] [#87](https://github.com/kamaleshdas1997/hms/issues/87) Redesign Hotel details (needs #75, #76)
- [x] [#88](https://github.com/kamaleshdas1997/hms/issues/88) Redesign Managers and Manager permissions (needs #75, #76)
- [x] [#89](https://github.com/kamaleshdas1997/hms/issues/89) Redesign the reports screen (needs #79)
- [x] [#90](https://github.com/kamaleshdas1997/hms/issues/90) Redesign Expenses and profit (needs #89)
- [x] [#91](https://github.com/kamaleshdas1997/hms/issues/91) Redesign Plan and use and History of changes (needs #75, #76)
- [x] [#92](https://github.com/kamaleshdas1997/hms/issues/92) Build the hotel Home page (needs #76)
- [x] [#93](https://github.com/kamaleshdas1997/hms/issues/93) Redesign Hotels list for the super user (needs #75, #76)
- [x] [#94](https://github.com/kamaleshdas1997/hms/issues/94) Redesign Add a hotel (needs #93)
- [x] [#95](https://github.com/kamaleshdas1997/hms/issues/95) Redesign Default permissions and Plans (needs #93)
- [ ] [#96](https://github.com/kamaleshdas1997/hms/issues/96) Remove the old styles (needs #79, #86, #93)
- [x] [#97](https://github.com/kamaleshdas1997/hms/issues/97) Update the Playwright tests and screenshots (needs #96)
- [x] [#98](https://github.com/kamaleshdas1997/hms/issues/98) Accessibility and phone pass (needs #96)
- [x] [#99](https://github.com/kamaleshdas1997/hms/issues/99) Add charts to reports (needs #89)
- [ ] [#100](https://github.com/kamaleshdas1997/hms/issues/100) Add dark mode (needs #96)

## Phase 7: Guest ID, signature and the police report

The plan is in [guest-id-and-police-report.md](guest-id-and-police-report.md). Task names A1 to E1 are the plan's; the numbers are the GitHub issues.

- [ ] [#101](https://github.com/kamaleshdas1997/hms/issues/101) Refresh the device's data only when it is useful
- [ ] [#102](https://github.com/kamaleshdas1997/hms/issues/102) Skip the extra front desk page request while offline mode is off (needs #101)
- [ ] [#103](https://github.com/kamaleshdas1997/hms/issues/103) Ask 'has anything changed?' before building the snapshot (needs #101)
- [ ] [#104](https://github.com/kamaleshdas1997/hms/issues/104) Pick several ID photos in the booking form, with a preview
- [ ] [#105](https://github.com/kamaleshdas1997/hms/issues/105) ID type and number, required for the main guest (needs #104)
- [ ] [#106](https://github.com/kamaleshdas1997/hms/issues/106) Optional signature on the booking (needs #105)
- [ ] [#107](https://github.com/kamaleshdas1997/hms/issues/107) Monthly police report as an Excel file (needs #105, #106)
- [ ] [#108](https://github.com/kamaleshdas1997/hms/issues/108) Match the police report to the police station's sample (needs #107)
- [ ] [#109](https://github.com/kamaleshdas1997/hms/issues/109) Decide the ID retention period and keep photos until they are reported (needs #107)
- [ ] [#110](https://github.com/kamaleshdas1997/hms/issues/110) Store a hotel's ID photos and signatures in the owner's Google Drive (needs #31, #33)

## Phase 8: Platform: Drizzle and a schema for each hotel

The plan is in [platform-plan.md](platform-plan.md). S-numbers are the plan's names; the numbers are the GitHub issues. Backups are #19 in Phase 1 and must be done before any real hotel is added. Tests run in GitHub Actions and only `develop` and `main` are used: each step is pushed to `develop`, and `main` follows from a green `develop`.

- [ ] [#111](https://github.com/kamaleshdas1997/hms/issues/111) S1: Run every check on every pull request
- [ ] [#126](https://github.com/kamaleshdas1997/hms/issues/126) S14: Prepare the Supabase projects (needs #111)
- [ ] [#113](https://github.com/kamaleshdas1997/hms/issues/113) S3: Describe the database in Drizzle (needs #111)
- [ ] [#114](https://github.com/kamaleshdas1997/hms/issues/114) S4: Run Drizzle through withDb, with the audit log for both clients (needs #113)
- [ ] [#115](https://github.com/kamaleshdas1997/hms/issues/115) S5: Convert the platform files and the audit log to Drizzle (needs #114)
- [ ] [#116](https://github.com/kamaleshdas1997/hms/issues/116) S6: Convert the hotel files to Drizzle (needs #114, #115)
- [ ] [#117](https://github.com/kamaleshdas1997/hms/issues/117) S7: Build the migration runner and remove Prisma (needs #115, #116)
- [ ] [#124](https://github.com/kamaleshdas1997/hms/issues/124) S8: Write the hotel schema (needs #117)
- [ ] [#125](https://github.com/kamaleshdas1997/hms/issues/125) S9: Choose the schema for each request (needs #124)
- [ ] [#127](https://github.com/kamaleshdas1997/hms/issues/127) S10: Create a schema when a hotel is onboarded (needs #125, #126)
- [ ] [#128](https://github.com/kamaleshdas1997/hms/issues/128) S11: Test isolation between schemas (needs #125)
- [ ] [#129](https://github.com/kamaleshdas1997/hms/issues/129) S12: Remove the hotel tables from hms (no data to move) (needs #127, #128)
- [ ] [#130](https://github.com/kamaleshdas1997/hms/issues/130) S13: Run daily jobs and show totals across hotels (needs #125, #33)
- [ ] [#131](https://github.com/kamaleshdas1997/hms/issues/131) S15: Back up and restore one hotel (needs #19, #124, #126)
- [ ] [#132](https://github.com/kamaleshdas1997/hms/issues/132) S16: Deploy and roll back from GitHub (replaces #57, #64, #65) (needs #117, #126)
- [ ] [#133](https://github.com/kamaleshdas1997/hms/issues/133) S17: Go live (needs #129, #131, #132, #55)
