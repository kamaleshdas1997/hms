"use client";

import { useState } from "react";
import { ArrowLeft, Clock, Eye, EyeOff } from "lucide-react";
import { totalsOf, type BookingRecord, type GuestRecord } from "@/shared/bookings";
import { FOREIGN_FIELDS, isForeign } from "@/shared/foreign-guest";
import { idTypeLabel, maskedId } from "@/shared/guest-id";
import { rupees } from "@/shared/money";
import { dayOf } from "@/shared/offline";
import { balance, METHOD_LABEL, STATUS_LABEL, type PaymentData } from "@/shared/payments";
import { Button, Card, Chip, TableScroll } from "@/components/ui";
import { BillPanel } from "./bill-panel";
import { BookingHeader, formatDay, savedLast4Of, type Data } from "./bookings";
import { PaymentsPanel } from "./payments";

/** The date as "29 Dec 2026", and the time of day as "3:07 pm" (12-hour, no seconds), in the hotel's own time zone. */
const dateIn = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
const timeIn = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));
const fullDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** For a cell that holds free text: a limited width, and long words are broken instead of pushing the table wider. */
const LONG = "max-w-56 whitespace-normal [overflow-wrap:anywhere]";

const KIND: Record<PaymentData["kind"], string> = { payment: "Payment", refund: "Refund", reversal: "Reversal" };

/** One labelled value of a read-only block. Nothing here can be typed into. */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 font-semibold [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

const Facts = ({ children }: { children: React.ReactNode }) => (
  <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
);

/** The ID number of a guest in full, for people who may look at IDs. Every look is written to the audit log by the server. */
function RevealNumber({ guestId }: { guestId: string }) {
  const [shown, setShown] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  async function toggle() {
    if (shown !== null) return setShown(null);
    setProblem("");
    try {
      const reply = await fetch(`/api/guests/id-number/${guestId}`, { cache: "no-store" });
      const body = (await reply.json().catch(() => ({}))) as { number?: string; error?: string };
      if (!reply.ok || !body.number) return setProblem(body.error ?? "The number could not be shown.");
      setShown(body.number);
    } catch {
      setProblem("The number needs the internet to be shown.");
    }
  }
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2 text-sm font-normal">
      <Button variant="ghost" type="button" onClick={() => void toggle()}>
        {shown === null ? <Eye className="size-4" aria-hidden="true" /> : <EyeOff className="size-4" aria-hidden="true" />}
        {shown === null ? "Show the full number" : "Hide it"}
      </Button>
      {shown !== null && <code>{shown}</code>}
      {problem && <span role="alert" className="text-danger-700">{problem}</span>}
    </span>
  );
}

function GuestBlock({ guest, main, many, canReveal }: { guest: GuestRecord; main: boolean; many: boolean; canReveal: boolean }) {
  const last4 = savedLast4Of(guest);
  const photos = guest.idPhotos ?? 0;
  const details = isForeign(guest.nationality) ? FOREIGN_FIELDS.filter((f) => (guest[f.key] ?? "").trim() !== "") : [];
  return (
    <div className="grid gap-3 rounded-xl border border-line p-4">
      {many && <p className="m-0 flex items-center gap-2 text-sm font-semibold">{main ? <>Main guest <Chip tone="good">On the bill</Chip></> : "Guest"}</p>}
      <Facts>
        <Fact label="Name">{guest.name}</Fact>
        <Fact label="Phone">{guest.phone}</Fact>
        <Fact label="Nationality">{guest.nationality || "Indian"}</Fact>
        <Fact label="Address">{guest.address || "Not given"}</Fact>
        <Fact label="ID type">{guest.idType ? idTypeLabel(guest.idType, guest.idTypeOther) : "Not given"}</Fact>
        <Fact label="ID number">
          {last4 ? maskedId(last4) : "Not given"}
          {last4 && canReveal && <RevealNumber guestId={guest.id} />}
        </Fact>
        <Fact label="ID photos">
          {photos > 0 ? `${photos} saved` : (guest.idPhotosErased ?? 0) > 0 ? "Deleted after the retention period" : "None"}
        </Fact>
      </Facts>
      {details.length > 0 && (
        <div>
          <p className="m-0 mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Passport and visa details</p>
          <Facts>{details.map((f) => <Fact key={f.key} label={f.label}>{guest[f.key]}</Fact>)}</Facts>
        </div>
      )}
    </div>
  );
}

/**
 * A booking whose guest has checked out, opened to look at, not to change: the guests with their ID and signature, the stay, the
 * bill and the payments. Nothing in it saves anything, except that a balance still due can be paid and the bill can be issued.
 */
export function BookingView({ booking, data, today, back }: { booking: BookingRecord; data: Data; today: string; back: () => void }) {
  const numbers = new Map(data.rooms.map((r) => [r.id, r.number]));
  const linked = (booking.guests ?? []).flatMap((l) => {
    const guest = data.guests.find((g) => g.id === l.guestId);
    return guest ? [{ guest, main: l.main }] : [];
  });
  const totals = totalsOf(booking);
  const entries = data.payments.filter((p) => p.bookingId === booking.id).sort((a, b) => (a.createdAt ?? a.updatedAt).localeCompare(b.createdAt ?? b.updatedAt));
  const bal = balance(totals.totalPaise, entries);
  const signed = booking.signed === true || data.pendingSignatures.has(booking.id);
  const canRecord = data.permissions.includes("payment.record");
  const timeZone = data.hotel?.timeZone ?? "Asia/Kolkata";
  return (
    <>
      <p className="mb-3"><Button variant="secondary" type="button" onClick={back}><ArrowLeft className="size-4" aria-hidden="true" />Back to bookings</Button></p>
      <BookingHeader booking={booking} data={data} />
      <div className="booking-grid">
        <div className="booking-main grid gap-5">
          <Card as="section" id="booking-details" className="scroll-mt-44" aria-label="Guest details">
            <h3>Guest details</h3>
            {linked.length ? (
              <div className="grid gap-3">
                {linked.map(({ guest, main }) => (
                  <GuestBlock key={guest.id} guest={guest} main={main} many={linked.length > 1} canReveal={data.permissions.includes("guest.view_id")} />
                ))}
              </div>
            ) : (
              // Made before guests were kept as records: only what the booking itself holds.
              <Facts>
                <Fact label="Name">{booking.guestName}</Fact>
                <Fact label="Phone">{booking.guestPhone}</Fact>
                <Fact label="Address">{booking.guestAddress || "Not given"}</Fact>
              </Facts>
            )}
            <h4 className="mb-1 mt-5">Signature</h4>
            <p className="m-0 text-sm">{signed ? "The guest's signature is saved." : "No signature was taken."}</p>
          </Card>

          <Card as="section" id="booking-stay" className="scroll-mt-44" aria-label="Stay details">
            <h3>Stay details</h3>
            <Facts>
              <Fact label="Check-in">{formatDay(booking.checkIn)}</Fact>
              <Fact label="Checkout">{formatDay(booking.checkOut)}</Fact>
              <Fact label="Nights">{booking.nights.length}</Fact>
              {booking.checkedInAt && <Fact label="Checked in at">{new Date(booking.checkedInAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}</Fact>}
              {booking.checkedOutAt && <Fact label="Checked out at">{new Date(booking.checkedOutAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}</Fact>}
            </Facts>
            <TableScroll tabIndex={0} className="mt-4">
              <table aria-label="Nights of the stay">
                <thead><tr><th>Night</th><th>Room</th><th>Price, before GST</th></tr></thead>
                <tbody>
                  {booking.nights.map((n) => (
                    <tr key={n.date}><td>{formatDay(n.date)}</td><td>Room {numbers.get(n.roomId) ?? "?"}</td><td>{rupees(n.pricePaise)}</td></tr>
                  ))}
                  {(booking.charges ?? []).map((c) => (
                    <tr key={c.id}><td className={LONG}>{c.name}</td><td>Extra</td><td>{rupees(c.pricePaise)}</td></tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            <Facts>
              <Fact label="Room price, before GST">{rupees(totals.basePaise)}</Fact>
              <Fact label="GST">{rupees(totals.gstPaise)}</Fact>
              <Fact label="Booking total">{rupees(totals.totalPaise)}</Fact>
            </Facts>
          </Card>

          <div id="booking-bill" className="scroll-mt-44"><BillPanel booking={booking} data={data} /></div>

          <Card as="section" id="booking-payments" className="scroll-mt-44" aria-label="Payment details">
            <h3>Payment details</h3>
            <Facts>
              <Fact label="Booking total">{rupees(totals.totalPaise)}</Fact>
              <Fact label="Paid">{rupees(bal.netPaidPaise)}</Fact>
              <Fact label={bal.duePaise < 0 ? "Paid in advance" : "Balance due"}>{rupees(Math.abs(bal.duePaise))} <Chip tone={bal.status === "paid" || bal.status === "overpaid" ? "good" : bal.status === "partly_paid" ? "warning" : "neutral"}>{STATUS_LABEL[bal.status].split(" (")[0]}</Chip></Fact>
            </Facts>
            {entries.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No payments were recorded.</p>
            ) : (
              <TableScroll tabIndex={0} className="mt-4">
                <table aria-label="Payments">
                  <thead><tr><th className="whitespace-nowrap">Date</th><th>Method</th><th>Note</th><th>By</th><th>Amount</th></tr></thead>
                  <tbody>
                    {entries.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <span className="block whitespace-nowrap font-medium">{dateIn(p.createdAt ?? p.updatedAt, timeZone)}</span>
                          <span className="mt-0.5 flex items-center gap-1 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                            <Clock className="size-3" aria-hidden="true" />{timeIn(p.createdAt ?? p.updatedAt, timeZone)}
                          </span>
                          {/* A payment dated on another day than the one it was entered on says so. */}
                          {dayOf(new Date(p.createdAt ?? p.updatedAt), timeZone) !== p.paidOn && <small className="mt-0.5 block text-xs text-muted-foreground">Paid on {fullDay(p.paidOn)}</small>}
                        </td>
                        <td>{METHOD_LABEL[p.method]}</td>
                        {/* A long note or name wraps inside its column and never widens the table. */}
                        <td className={LONG}>{p.kind === "payment" ? p.note : p.reason || p.note}</td>
                        <td className={LONG}>{p.recordedByName}</td>
                        <td>
                          {p.kind === "refund" ? `− ${rupees(p.amountPaise)}` : rupees(p.amountPaise)}
                          {/* The kind of entry is not a column: a refund or a reversal is named under its amount, a payment needs no name. */}
                          {p.kind !== "payment" && <small className="block text-xs text-muted-foreground">{KIND[p.kind]}</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
            {/* A guest who left owing money can still pay: the same panel as before, shown only while something is due. */}
            {bal.duePaise > 0 && canRecord && (
              <div className="mt-5">
                <PaymentsPanel booking={booking} payments={data.payments} canRecord canRefund={data.permissions.includes("payment.refund")} today={today} />
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
