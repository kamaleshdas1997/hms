# What the report figures mean

Every report in the app is worked out by one function (`buildReport` in `src/shared/reports.ts`), so the screen, the GST
summary and the exports always agree. Amounts are in rupees, kept as whole paise. Only the **owner** can ask for them
(the `report.view` permission): the server refuses anyone else, whatever the screen shows.

## The period

A period is a first and a last day, both included, in the **hotel's time zone**.

| Period | From | To |
| --- | --- | --- |
| Daily | that day | that day |
| Weekly | the Monday on or before the day | the Sunday after it |
| Monthly | the 1st of the month | the last day of the month |
| Yearly | 1 April (the financial year, the same year GST uses) | 31 March |
| Custom | any first day | any last day, up to 3 years |

## Figures

- **Revenue** is the price before GST of the **nights stayed** in the period. A night is stayed when the booking is
  *checked in* or *checked out*. The night belongs to its own date (a stay from the 30th to the 2nd puts two nights in
  one month and one in the next), not to the day the booking was made or paid. A night uses the price saved on the
  booking, never the room's current price.
- **Extra charges** (a late checkout, an unused night kept) are revenue too, priced and taxed as saved. They belong to the
  day the guest checks out. For a booking that was cancelled or marked a no-show, whatever it keeps belongs to its
  check-in day.
- **Deductions** are the amounts the hotel gives away on those nights, such as a booking site's commission, as saved on
  each night.
- **Net income** is revenue less deductions.
- **GST is never income.** It is shown on its own line, "GST collected", and is left out of revenue and net income. A
  hotel that is not GST registered has none.
- **Booked, not yet stayed** is the price before GST of nights in the period on bookings still *booked*. It is shown
  for information and is not part of revenue.
- **Occupancy** is nights stayed divided by nights that could have been sold. Nights that could have been sold are the
  rooms the hotel has now (rooms that are not hidden) times the days in the period, less nights a room is marked under
  repair. A hotel with no rooms has no occupancy.
- **Money received** is by the day it was paid, not the day of the stay. A payment adds, a refund takes away, a reversal
  undoes its entry on the day of the reversal. It is split by cash, UPI and card. It can be more or less than revenue.
- **Pending dues** are, for bookings with a night in the period that were checked in or out, or kept a charge, the booking's
  whole total (with GST) less the money received so far, where that is more than nothing.

## What is counted

The report is worked out on the server from what devices have already sent. A change still waiting on a device that is
offline is not in it, and the report says when it was made.

## The GST summary

Worked out by `buildGstSummary` (`src/shared/gst-summary.ts`) from the **bills and credit notes as they were issued**, never from the booking as it is now.

- A bill belongs to the period of the day it was issued, in the hotel's time zone. A credit note belongs to the day it was made, whatever the date of its bill.
- **Taxable value, CGST and SGST by rate.** CGST is half of each line's GST rounded down, SGST the rest. A bill with GST taken off is shown at "No GST".
- **Credit notes are taken off** the rates of the bill they credit (shared among its rates in proportion, to the paisa) and are also listed one by one.
- The table is checked against the bills' own totals; the screen says so when it does not add up.
- **Bills with GST taken off** are listed with the reason and who did it.
- **Bills by device series**: one list for each series and year, with numbers that are not on the server and numbers made out of order (a device clock problem) pointed out.
- It is a summary, not a filed return, and says so. Only the owner can ask (`report.view`), through `GET /api/reports?report=gst&from=…&to=…`.

## Expenses and profit

The owner records running costs (`/api/expenses`, the **Expenses** tab of the reports screen). They are saved on the server, so this needs the internet, and they are the owner's alone: the database policies use the `report.view` permission, which only the owner can hold, so a manager sees nothing even by asking the database directly.

- An expense has a date, a category, an amount (whole paise, more than zero) and a note. It is **corrected in place** and **hidden**, never deleted; the audit log keeps what it was (`expense.added`, `expense.corrected`, `expense.hidden`, `expense.restored`).
- Categories start with a usual set, and can be added, renamed and hidden. A hidden category is not offered for new expenses; old expenses keep it. Two names that differ only by capitals count as the same.
- **Profit** is net income less the expenses dated in the period (hidden ones left out). GST is not in net income, so it is not in profit. A period can show a loss.

## Excel export

`GET /api/reports/export?type=report|gst|expenses&from=…&to=…` (the **Download … as an Excel file** link on each tab) gives an `.xlsx` file. It is made from the same rows as the screen's figures (`reportRows`, `gstRows`, `expensesRows` in `src/shared/csv.ts`), so the totals are the same; a test compares them. Owner only, the plan must include export, and every export is written to the audit log.

- **Real numbers.** Rupee amounts and counts are numbers in their cells, so they can be added up; rupees show two decimals. Headings are bold, columns are wide enough, and ₹ and Indian-language names are kept as they are.
- **Formula-safe.** Text is always written as text, never as a formula, so a guest called `=HYPERLINK(…)` stays a name. No apostrophe is needed.
- **Still available as rows.** The same rows can be written as a CSV (`reportCsv`, `gstCsv`, `expensesCsv`), which the Form C export still uses.
- The files are written with ExcelJS, which is used only to write files (see `scripts/check-audit.mjs`).

