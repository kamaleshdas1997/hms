"use client";

import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { issueBillOnDevice } from "@/local/bill-issue";
import { newId } from "@/local/ids";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { billPdf, creditNotePdf } from "@/shared/bill-pdf";
import { billLines, billTotals, chargesGst, GST_DUTY_REMINDER, rateWarnings, type BillRecord, type BillSnapshot } from "@/shared/bills";
import { totalsOf, type BookingRecord } from "@/shared/bookings";
import type { CreditNoteSnapshot } from "@/shared/credit-notes";
import { rupees, USUAL_GST } from "@/shared/money";
import { balance, STATUS_LABEL } from "@/shared/payments";
import type { Data } from "./bookings";
import { Button, Card, List, Notice, Switch, TableScroll, buttonClass } from "@/components/ui";

const percent = (bp: number) => `${bp / 100}%`;

const FONTS = ["/fonts/DejaVuSans-subset.ttf", "/fonts/DejaVuSans-Bold-subset.ttf"];

/** The PDF of an issued bill or a credit note, made on the device from what it said when it was issued. It works offline. */
function PdfLinks({ snapshot }: { snapshot: BillSnapshot | CreditNoteSnapshot }) {
  const [file, setFile] = useState<{ url: string; number: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const isCredit = "reason" in snapshot;
  useEffect(() => {
    let made: string | undefined;
    let current = true;
    void (async () => {
      try {
        const [regular, bold] = await Promise.all(FONTS.map(async (url) => {
          const reply = await fetch(url);
          if (!reply.ok) throw new Error("font");
          return new Uint8Array(await reply.arrayBuffer());
        }));
        const fonts = { regular: regular!, bold: bold! };
        const pdf = isCredit ? await creditNotePdf(snapshot as CreditNoteSnapshot, fonts) : await billPdf(snapshot as BillSnapshot, fonts);
        made = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
        if (current) setFile({ url: made, number: snapshot.number });
      } catch {
        if (current) setFailed(true);
      }
    })();
    return () => { current = false; if (made) URL.revokeObjectURL(made); };
    // An issued document never changes, so its number is all that tells one from another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.number]);
  if (failed) return <Notice tone="error" role="alert">The PDF could not be made on this device. Open the front desk once with the internet on, then try again.</Notice>;
  if (!file || file.number !== snapshot.number) return <p>Preparing the PDF…</p>;
  return (
    <p>
      <a href={file.url} target="_blank" rel="noopener" className={buttonClass()}>Open {snapshot.number} to print</a>{" "}
      <a href={file.url} download={`${isCredit ? "credit-note" : "bill"}-${snapshot.number}.pdf`} className={buttonClass("secondary")}>Download {snapshot.number} PDF</a>
    </p>
  );
}

/**
 * The credit notes already made for an issued bill, to look at and print. A bill that has been issued can no longer be cancelled
 * or credited from this screen, so there is no form here: only older credit notes are listed, and nothing at all when there are none.
 */
function CreditNotePanel({ bill, data }: { bill: BillRecord; data: Data }) {
  const notes = data.creditNotes.filter((n) => n.billId === bill.id).sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
  if (notes.length === 0) return null;
  return (
    <section aria-label="Credit notes">
      <h4>Credit notes</h4>
      <List>
        {notes.map((n) => (
          <li key={n.id}>
            <div>
              <strong>{n.number}: {rupees(n.totalPaise)}</strong>
              <span>{n.reason} · {n.issuedByName}, {new Date(n.issuedAt).toLocaleDateString("en-IN")}</span>
            </div>
            {n.snapshot && <PdfLinks snapshot={n.snapshot} />}
          </li>
        ))}
      </List>
    </section>
  );
}

/**
 * The bill of a stay, worked out from the prices, extra charges and GST rates saved on the booking. It is prepared on
 * the device, so it works offline. The "GST bill" box makes it a GST bill (ticked) or a bill without GST (unticked); unticking needs a permission.
 */
export function BillPanel({ booking, data }: { booking: BookingRecord; data: Data }) {
  const all = data.bills.filter((b) => b.bookingId === booking.id && b.status !== "void").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const bill = all.find((b) => b.status === "draft" || b.status === "issued");
  const cancelled = all.filter((b) => b.status === "cancelled");
  const registered = data.profile?.gstRegistered ?? false;
  const canCreate = data.permissions.includes("bill.create");
  const canRemove = data.permissions.includes("bill.remove_gst");
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [clockWarning, setClockWarning] = useState("");

  const save = async (next: Partial<BillRecord>) => {
    const user = (await localDb().meta.get("user"))?.value as { name?: string } | undefined;
    await new Store(localDb()).save("bills", {
      id: bill?.id ?? newId(), bookingId: booking.id, status: "draft", gstApplied: true, gstRemovedReason: "", gstRemovedByName: "", gstRemovedAt: null,
      ...(bill ?? {}), ...next,
      ...(next.gstApplied === false ? { gstRemovedByName: user?.name ?? "", gstRemovedAt: new Date().toISOString() } : {}),
    } as never);
  };

  const earlier = cancelled.map((c) => (
    <section key={c.id} aria-label={`Cancelled bill ${c.number}`}>
      <h4>Bill {c.number} (cancelled)</h4>
      <p>Cancelled by credit note. It is kept as it was issued.</p>
      {c.snapshot && <PdfLinks snapshot={c.snapshot} />}
      <CreditNotePanel bill={c} data={data} />
    </section>
  ));

  if (!bill) {
    return (
      <Card as="section" aria-label="Bill">
        <h3>Bill</h3>
        {earlier}
        <p>{cancelled.length ? "The earlier bill was cancelled. A corrected bill can now be made." : "No bill has been prepared for this stay yet."}</p>
        {canCreate ? (
          <Button type="button" onClick={() => void save({})}>{cancelled.length ? "Prepare corrected bill" : "Prepare bill"}</Button>
        ) : (
          <Notice>You do not have permission to create bills.</Notice>
        )}
      </Card>
    );
  }

  const charge = chargesGst(registered, bill);
  const totals = billTotals(booking, charge);
  const lines = billLines(booking, charge, (id) => data.rooms.find((r) => r.id === id)?.number ?? "?");
  const entries = data.payments.filter((p) => p.bookingId === booking.id);
  const bal = balance(totals.totalPaise, entries);
  const warnings = registered && charge ? rateWarnings(booking) : [];
  const editable = bill.status === "draft" && canCreate;
  const waiting = data.waiting.has(bill.id);
  const full = totalsOf(booking).totalPaise;

  const issue = async (force = false) => {
    const result = await issueBillOnDevice(localDb(), { bill, booking, rooms: data.rooms, force });
    if (result.ok) { setConfirming(false); setClockWarning(""); setMessage(""); return; }
    if (result.reason === "clock") { setClockWarning(result.message); return; }
    setConfirming(false);
    setMessage(result.message);
  };

  return (
    <Card as="section" aria-label="Bill">
      {earlier}
      <h3>{bill.status === "issued" ? `Bill ${bill.number} (issued)` : "Bill (draft)"}</h3>
      {bill.status === "issued" && (
        <div className="mb-3">
          {bill.issuedAt && (
            <p className="m-0">
              Issued on <strong>{new Intl.DateTimeFormat("en-IN", { timeZone: data.hotel?.timeZone, day: "numeric", month: "short", year: "numeric" }).format(new Date(bill.issuedAt))}</strong>
              {" "}at <strong>{new Intl.DateTimeFormat("en-IN", { timeZone: data.hotel?.timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(bill.issuedAt))}</strong>
              {bill.issuedByName && <> by <strong>{bill.issuedByName}</strong></>}.
            </p>
          )}
          <p className="m-0 mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Lock className="size-3.5" aria-hidden="true" />This bill is final. It cannot be changed or cancelled.
          </p>
        </div>
      )}
      {bill.status === "issued" && bill.snapshot && <PdfLinks snapshot={bill.snapshot} />}
      {bill.gstCheck === "differs" && (
        <Notice tone="warning" role="alert">
          The server worked out the GST for this stay differently{bill.gstDifference ? ` (it expected ${rupees(bill.gstDifference.expected.gstPaise)} GST and ${rupees(bill.gstDifference.expected.totalPaise)} in total; the bill says ${rupees(bill.gstDifference.issued.gstPaise)} and ${rupees(bill.gstDifference.issued.totalPaise)})` : ""}. The bill was not changed. Cancel it with a credit note and issue a corrected bill.
        </Notice>
      )}
      {bill.issueNote && <Notice tone="warning" role="alert">{bill.issueNote}</Notice>}
      {waiting && <Notice>Not sent to the server yet.</Notice>}
      {message && <Notice tone="error" role="alert">{message}</Notice>}
      <TableScroll tabIndex={0}>
      <table aria-label="Bill lines">
        <thead><tr><th>Item</th><th>Qty</th><th>Before GST</th>{registered && <th>GST</th>}<th>Amount</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>{l.description}</td><td>{l.quantity}</td><td>{rupees(l.basePaise)}</td>
              {registered && <td>{charge ? `${rupees(l.gstPaise)} (${percent(l.gstRateBp)})` : "—"}</td>}
              <td>{rupees(l.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </TableScroll>
      <table aria-label="Bill totals">
        <tbody>
          <tr><th scope="row">{registered ? "Taxable value" : "Amount"}</th><td>{rupees(totals.basePaise)}</td></tr>
          {registered && charge && <tr><th scope="row">CGST</th><td>{rupees(totals.cgstPaise)}</td></tr>}
          {registered && charge && <tr><th scope="row">SGST</th><td>{rupees(totals.sgstPaise)}</td></tr>}
          <tr><th scope="row">Bill total</th><td><strong>{rupees(totals.totalPaise)}</strong></td></tr>
          <tr><th scope="row">Paid (after refunds)</th><td>{rupees(bal.netPaidPaise)}</td></tr>
          <tr><th scope="row">{bal.duePaise < 0 ? "Paid in advance" : "Balance due"}</th><td>{rupees(Math.abs(bal.duePaise))}</td></tr>
          <tr><th scope="row">Payment status</th><td>{STATUS_LABEL[bal.status]}</td></tr>
        </tbody>
      </table>

      {registered && (
        <div>
          <Switch>
            <span>GST bill</span>
            <input
              type="checkbox" checked={charge} disabled={!editable || (charge && !canRemove)}
              onChange={(e) => void save(e.target.checked ? { gstApplied: true, gstRemovedReason: "" } : { gstApplied: false })}
            />
          </Switch>
          <small>{charge ? "Ticked: GST is added to this bill." : `Not ticked: this bill has no GST. ${GST_DUTY_REMINDER}`}</small>
          {charge && !canRemove && <Notice>You do not have permission to make a bill without GST.</Notice>}
        </div>
      )}
      {warnings.map((w) => (
        <Notice tone="warning" key={`${w.chargedPaise}-${w.currentRateBp}`} role="alert">
          {w.nights} {w.nights === 1 ? "night is" : "nights are"} charged {rupees(w.chargedPaise)} a night, which is above {rupees(USUAL_GST.thresholdPaise)}. This bill uses {percent(w.currentRateBp)}; the usual rate for such prices is {percent(w.suggestedRateBp)}. Check the GST rate with your accountant.
        </Notice>
      ))}
      {bill.status === "issued" && <CreditNotePanel bill={bill} data={data} />}
      {editable && !confirming && (
        <p>
          <Button type="button" onClick={() => setConfirming(true)}>Issue bill</Button>{" "}
          <Button variant="secondary" type="button" onClick={() => void new Store(localDb()).remove("bills", bill.id)}>Throw away this draft</Button>
        </p>
      )}
      {editable && confirming && (
        <div role="group" aria-label="Issue this bill">
          <Notice tone="warning">An issued bill is final. It gets the next number of this device and cannot be changed or cancelled. Check it before you issue it.</Notice>
          {clockWarning && <Notice tone="error" role="alert">{clockWarning}</Notice>}
          <Button type="button" onClick={() => void issue(false)}>Yes, issue this bill</Button>{" "}
          {clockWarning && <Button variant="secondary" type="button" onClick={() => void issue(true)}>Issue anyway, the clock is right</Button>}{" "}
          <Button variant="secondary" type="button" onClick={() => { setConfirming(false); setClockWarning(""); }}>Not yet</Button>
        </div>
      )}
    </Card>
  );
}
