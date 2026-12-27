# Hotel management app plan

## Summary

This is an internal hotel management web app for three roles: super user (app owner), owner and manager. It is not a public booking site.

- **Stack:** a React web app using Next.js, with PostgreSQL and login on Supabase, and Prisma for data access and migrations. There is one database for all hotels, with each row locked to its hotel. ID photos sit in private file storage. GitHub Actions handles deployment and rollback.
- **Devices:** one responsive web app, installable on phones and desktops (PWA). It works offline by default. Tauri can wrap the same code later if a hotel needs direct printer or hardware access.
- **Permissions:** managers start with a default set. The owner can change it.
- **GST:** each room has its own GST rate. Bills have GST ticked by default, and a manager or owner can untick it for one bill.

## Roles and permissions

A new hotel gets the default permissions below. The owner can then switch manager permissions on or off for their own hotel.

| Area | What the person can do | Owner | Manager by default |
| --- | --- | --- | --- |
| Bookings | Create and edit bookings | Yes | On |
| Bookings | Cancel a booking or mark a no-show | Yes | On |
| Guests | Add guests and upload ID photos | Yes | On |
| Guests | View saved ID photos | Yes | On |
| Payments | Record payments and balances | Yes | On |
| Payments | Refund money | Yes | Off |
| Billing | Create GST bills | Yes | On |
| Billing | Remove GST from a bill | Yes | On |
| Billing | Cancel a bill with a credit note | Yes | Off |
| Rooms | Mark a room clean, dirty or under repair | Yes | On |
| Rooms | Change rooms, prices and GST rates | Yes | Off |
| Hotel | Edit hotel details | Yes | Off |
| Staff | Add or remove managers | Yes | Off |
| Reports | See revenue and income reports | Yes | Not offered |

**What the owner sees:** a “Manager permissions” page, grouped by area, with one on/off switch per row.

- Each switch has a plain sentence, such as “Manager can refund money”. Internal codes are never shown.
- Risky switches (refunds, credit notes, prices, staff) show a short warning before saving.
- “Reset to default” restores the starting set.
- A change applies to all managers of that hotel from their next action, and is logged.

The super user defines which permissions exist and the defaults. Reports stay owner only, as in your requirement. Every new user must change their password at first login.

## Rooms, pricing and GST

Each room carries its own price and GST rate, and the bill starts from them.

**Room setup**

- Room type, room number, price per night, deductions and check-in/out times.
- GST rate per room, typed by the owner as a percentage. The super user does not set GST. When the law changes, each owner updates their own rooms.
- The app fills in the usual rate for the price, and the owner can type another.

**Current rates for hotel rooms**

| Charge per room per night | GST | Input tax credit |
| --- | --- | --- |
| Up to ₹7,500 | 5% | Not allowed |
| Above ₹7,500 | 18% | Allowed |

The rate follows the amount actually charged, not the listed price ([Tax Garden](https://taxgarden.in/blog/gst-on-hotel-accommodation-services-india-rates-2026), [GST Council FAQ](https://gstcouncil.gov.in/sites/default/files/2025-09/faq.pdf)). So if a discount or markup moves a night across ₹7,500, the bill warns and suggests the matching rate. Have your accountant confirm the rates before launch.

**Billing**

- GST is ticked by default. A manager or owner can untick it for one bill and must pick a reason. The bill and the audit log keep who did it.
- Unticking does not remove a legal duty to pay GST. A GST-registered hotel should use it only for genuine exemptions.
- A hotel marked “not GST registered” never charges GST.
- A GST bill shows the hotel’s GSTIN, guest details, SAC 996311, taxable value, CGST and SGST, and a serial number from the device’s own series that restarts each financial year.
- An issued bill cannot be edited. Corrections use a credit note.

**Money per night**, for a ₹2,000 room with a 10% deduction, price entered before GST:

| Item | Amount |
| --- | --- |
| Room price | ₹2,000 |
| GST at 5% (CGST ₹50, SGST ₹50) | ₹100 |
| Guest pays | ₹2,100 |
| Deduction, 10% of room price | ₹200 |
| Net income | ₹1,800 |

GST is collected for the government, so reports show it separately and never count it as income. A hotel setting allows prices that already include GST.

## Working offline

The app works offline by default. Front desk work is saved on the device first and sent to the server when the internet returns.

- **Available offline:** bookings, calendar, guests, ID photo upload, payments, check-in and checkout, housekeeping, and GST bills.
- **Needs internet:** first login on a device, password reset, hotel onboarding, staff, permissions, room and price changes, subscription plans, credit notes, viewing saved ID photos, and exports.
- **Sync:** each change waits in a queue on the device and is sent once. The server checks permissions and rules again. Sync runs while the app is open, because [iPhones do not support background sync](https://firt.dev/notes/pwa-ios/).
- **Conflicts:** changes to different fields are combined. If two people change the same field, the second person picks a value. Payments from both devices are kept.
- **Double bookings:** if two devices book the same room offline, the first to reach the server keeps it. The other goes to a "Needs attention" list. An offline booking shows as "not confirmed yet" until it syncs.
- **Bill numbers:** each device has its own number series, so two devices never issue the same number. [GST invoice rules](https://cbic-gst.gov.in/gst-invoice-rules.html) allow several series if each number is unique in the financial year. Have your accountant confirm this.
- **Lost devices and removed staff:** data on the device is encrypted and opened with a PIN. Offline access ends after 7 days without a sync (assumed). The owner can remove a device, which clears it at its next connection.

## Missing parts and how each will work

### Stay and money

| Part | Plan | Phase |
| --- | --- | --- |
| Room availability | Calendar by room number. The database blocks two bookings for the same room and dates. | 3 |
| Price snapshot | Each booking saves its price, deductions and GST rate, so later edits leave old reports unchanged. | 3 |
| Payments ledger | Every payment and refund is a separate entry with date, amount, method (cash, UPI, card) and who recorded it. Balance is calculated from these. | 3 |
| Check-in and checkout | Status moves from booked to checked in to checked out. Includes early or late checkout, extension, room change, cancellation and no-show. | 3 |
| Housekeeping | A room turns dirty at checkout. Staff mark it clean or under repair, and a room under repair cannot be booked. | 3 |
| GST bill | PDF to print or share, as described above. | 3 |
| Expenses | Owner records expenses by category, and reports then show profit. | 4 |

### Compliance and security

| Part | Plan | Phase |
| --- | --- | --- |
| Foreign guests | Nationality, passport and visa fields, plus a Form C export for the manager to file. | 3 |
| ID photo privacy | Encrypted storage, short-lived view links, every view logged, automatic deletion after a set period. Consent notice for India’s data protection (DPDP) law. | 3 |
| Login safety | Password reset by email, lockout after repeated failures, session timeout. Optional two-step login. | 1 and 5 |
| Audit log | Records who did what and when, including super user access to a hotel. Recording starts in phase 1; the screen comes in phase 5. | 1 and 5 |

### Platform

| Part | Plan | Phase |
| --- | --- | --- |
| Multiple hotels per owner | One login can own several hotels and switch between them. Built into the data model from the start. | 1 |
| Safe delete and backups | Records are hidden, not erased (ID photos follow the deletion period). Daily backups with a restore test. | 1 |
| Time zone | Times are stored in one standard form and shown in the hotel’s time zone, IST by default. | 1 |
| Payment integration later | Plan and subscription invoice tables exist now, so a payment gateway can be added without reshaping data. | 5 |

## Build phases

1. **Foundation:** login, forced password change, roles and the manager permissions page, super user onboarding of hotels, offline storage and sync.
2. **Setup:** hotel details, room types, rooms, prices, GST rates and deductions.
3. **Daily work:** booking calendar, guests and ID photos, payments, check-in and checkout, housekeeping, GST bills.
4. **Reports:** daily, weekly, monthly, yearly and custom range, with GST summary, expenses and CSV export.
5. **Business:** subscription limits and expiry, audit log screen, two-step login, security hardening.

### Subscription plans

| Plan | Price per month | Rooms | Staff | Report history |
| --- | --- | --- | --- | --- |
| Trial, 14 days | Free | 10 | 2 | 3 months |
| Starter | ₹999 | 10 | 2 | 3 months |
| Growth | ₹2,499 | 40 | 5 | 1 year, CSV export |
| Pro | ₹4,999 | 100 | Unlimited | Full, with audit log |
| Enterprise | Custom | Custom | Custom | Full |

Prices are placeholders. After expiry there is a grace period, then the hotel becomes read-only.

## Open questions

- [ ] Are the subscription plans and prices fine, or should pricing depend on room count only?
- [ ] Are room prices usually quoted before GST (assumed here) or including it?
- [ ] How long should ID photos be kept before deletion?
