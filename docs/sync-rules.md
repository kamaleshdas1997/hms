# Sync rules: what happens when two devices change the same thing

The server's copy is the final one. A device works offline and sends its changes later (see
README, "Working offline"). When a change arrives, the server applies the rule of that record
type. Every refusal and conflict is written to the audit log (`sync.rejected`, `sync.conflict`)
and shown to the person in **Needs attention** on the front desk, until they deal with it.

## The four rules

| Rule | Used for | What happens |
| --- | --- | --- |
| **Merge by field** | Records people edit: rooms, prices, guests, settings | Changes to different fields are combined. If both changed the same field, the server's value stays and the second person sees both values and picks one: **Keep theirs** or **Use mine** (sent again, starting from the server's value). Helper: `mergeFields` in `src/server/conflicts.ts`. |
| **Only grows** | Payments, refunds, credit notes, audit entries | A new entry is always kept, so two devices adding entries keep both. An entry that exists is never overwritten or removed: the person adds a correcting entry. Helper: `assertNewEntry`. |
| **Rule check** | Bookings (no double booking), bill numbers, plan limits | The change is checked against the rule again on the server. If it breaks the rule it is not applied, and goes to Needs attention with the reason and choices to fix it (`NeedsAttention` with `choices`). |
| **Server only** | Anything the device must not decide: permissions, plans, staff | Devices cannot change these offline at all. |

## Record types

Each task that makes a device-editable table adds a row here and calls `registerSyncTable`
with its permission and rule (`src/server/sync.ts`).

| Record | Rule | Notes |
| --- | --- | --- |
| `bookings` | Merge by field, plus **rule check** for the room | A booking carries its nights (room, saved price, GST rate and deductions of each night). If the room is already held on a night, the change is refused with "Move to room N" choices for the free rooms. Two edits to different fields combine. Bookings are never deleted: cancelling frees the room. Handler: `src/server/bookings.ts`. |
| `guests` | Merge by field | A person's name, phone and address. Needs `guest.edit`. Never erased: taking a guest off a booking removes only the link. Handler: `src/server/guests.ts`. |
| `bookings.guests` | Part of the booking | The list of who is on a booking, with one main guest. Changing it needs `guest.edit` and is compared as one field. |
| `payments` | Only grows | Payments, refunds and reversals. An entry that exists is never overwritten (`assertNewEntry`); two devices adding entries keep both, and a resulting overpayment shows as an advance and is flagged in the audit log. Refunds that together exceed the money paid are held for the owner. Handler: `src/server/payments.ts`. |
| `bills` | Merge by field, plus **rule check** for one bill per stay | A draft bill holds only the GST choice (ticked or not, with a reason); amounts are worked out from the booking. Taking GST off needs `bill.remove_gst` and a reason, and the server records who and when. A second active bill for the same stay is refused and goes to Needs attention. Issuing sends the number, financial year, serial and what the bill said; the server accepts it only from the device that owns the series, refuses a number used before, and flags (never changes) a GST difference. An issued bill cannot be changed. Deleting a draft voids it. Handler: `src/server/bills.ts`. |
| `creditNotes` | Server only | Devices cannot make credit notes offline: they need the internet so that credit notes keep one number series per hotel. Each is issued through `POST /api/credit-notes`, only grows, and comes down to devices with the snapshot so it can be shown and printed offline. Handler: `src/server/credit-notes.ts`. |

## How a person settles a conflict

- **Same field changed on two devices:** the later arrival sees "theirs" and "yours" for each field.
  *Keep theirs* drops the change. *Use mine* sends it again with the server's value as its starting point.
- **Refused change with choices** (for example "Move to room 104"): picking a choice sends the change again
  with the choice's fix applied. *Dismiss* gives it up, and the person has seen the reason.
