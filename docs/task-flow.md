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
