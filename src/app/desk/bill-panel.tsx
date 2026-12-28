"use client";

import { useEffect, useState } from "react";
import { issueBillOnDevice } from "@/local/bill-issue";
import { newId } from "@/local/ids";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { billPdf, creditNotePdf } from "@/shared/bill-pdf";
import { billLines, billTotals, chargesGst, GST_DUTY_REMINDER, gstChoiceProblem, rateWarnings, type BillRecord, type BillSnapshot } from "@/shared/bills";
import { totalsOf, type BookingRecord } from "@/shared/bookings";
import { creditLeft, type CreditNoteSnapshot } from "@/shared/credit-notes";
import { parseRupees, rupees, USUAL_GST } from "@/shared/money";
import { balance, STATUS_LABEL } from "@/shared/payments";
import type { Data } from "./bookings";
import { Button, Card, Labeled, List, Notice, Switch, TableScroll, buttonClass } from "@/components/ui";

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

/** Whether the device has the internet: credit notes need it. */
function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return online;
}

/** Cancels an issued bill, wholly or in part, with a credit note. Needs the internet, because credit notes share one number series. */
function CreditNotePanel({ bill, data }: { bill: BillRecord; data: Data }) {
  const online = useOnline();
  const notes = data.creditNotes.filter((n) => n.billId === bill.id).sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
  const total = bill.snapshot?.totals.totalPaise ?? 0;
  const left = creditLeft(total, notes);
  const [part, setPart] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState(() => newId()); // the same id on a retry, so a credit note is never made twice; a new one after it was made
  const canIssue = data.permissions.includes("bill.credit_note");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const paise = part ? parseRupees(amount) : undefined;
    if (part && !paise) return setMessage("Enter the amount to credit as rupees, like 500 or 500.50.");
    if (part && paise! > left) return setMessage(`A credit note cannot be more than what is left of the bill, ${rupees(left)}.`);
    if (reason.trim().length < 3) return setMessage("Give a reason for the credit note.");
    setBusy(true);
    setMessage("");
    try {
      const reply = await fetch("/api/credit-notes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, billId: bill.id, ...(paise ? { amountPaise: paise } : {}), reason: reason.trim() }),
      });
      const body = (await reply.json().catch(() => ({}))) as { error?: string; note?: { number: string } };
      if (!reply.ok) return setMessage(body.error ?? "The credit note could not be made.");
      setMessage(`Credit note ${body.note?.number} issued.`);
      setReason(""); setAmount(""); setPart(false); setId(newId());
      window.dispatchEvent(new Event("focus")); // brings the device up to date now
    } catch {
      setMessage("The credit note could not be made. Check the internet and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Credit notes">
      <h4>Credit notes</h4>
      {notes.length > 0 && (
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
      )}
      {left > 0 && canIssue && (
        <form onSubmit={submit} aria-label="Issue a credit note">
          {!online && <Notice tone="warning" role="alert">Credit notes need the internet, because they are numbered in one series for the hotel. Connect and try again.</Notice>}
          {message && <Notice role="status">{message}</Notice>}
          <p>Still to credit: {rupees(left)}.</p>
          <Switch><span>Only part of the bill</span><input type="checkbox" checked={part} onChange={(e) => setPart(e.target.checked)} /></Switch>
          {part && <Labeled as="div"><label><span>Amount to credit (₹, with GST)</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label></Labeled>}
          <Labeled as="div"><label><span>Reason for the credit note</span><input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label></Labeled>
          <Button type="submit" disabled={busy || !online}>{part ? "Issue credit note" : notes.length ? "Credit the rest of the bill" : "Cancel the whole bill"}</Button>
        </form>
      )}
      {left > 0 && !canIssue && <Notice>You do not have permission to cancel an issued bill.</Notice>}
      {message && !(left > 0 && canIssue) && <Notice role="status">{message}</Notice>}
    </section>
  );
}

/**
 * The bill of a stay, worked out from the prices, extra charges and GST rates saved on the booking. It is prepared on
 * the device, so it works offline. GST is charged unless it is taken off for this bill, which needs a permission and a reason.
 */
export function BillPanel({ booking, data }: { booking: BookingRecord; data: Data }) {
  const all = data.bills.filter((b) => b.bookingId === booking.id && b.status !== "void").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const bill = all.find((b) => b.status === "draft" || b.status === "issued");
  const cancelled = all.filter((b) => b.status === "cancelled");
  const registered = data.profile?.gstRegistered ?? false;
  const canCreate = data.permissions.includes("bill.create");
  const canRemove = data.permissions.includes("bill.remove_gst");
  const [unticking, setUnticking] = useState(false);
  const [reason, setReason] = useState("");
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

  async function untick(event: React.FormEvent) {
    event.preventDefault();
    const problem = gstChoiceProblem(registered, { gstApplied: false, gstRemovedReason: reason }, canRemove);
    if (problem) return setMessage(problem);
    await save({ gstApplied: false, gstRemovedReason: reason.trim() });
    setUnticking(false); setReason(""); setMessage("");
  }

  return (
    <Card as="section" aria-label="Bill">
      {earlier}
      <h3>{bill.status === "issued" ? `Bill ${bill.number} (issued)` : "Bill (draft)"}</h3>
      {bill.status === "issued" && (
        <p>Issued {bill.issuedAt ? new Date(bill.issuedAt).toLocaleString("en-IN") : ""}{bill.issuedByName && ` by ${bill.issuedByName}`}. An issued bill is final and cannot be changed; to correct it, cancel it with a credit note.</p>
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
            <span>Charge GST on this bill</span>
            <input
              type="checkbox" checked={charge} disabled={!editable || (charge && !canRemove)}
              onChange={(e) => (e.target.checked ? void save({ gstApplied: true, gstRemovedReason: "" }) : setUnticking(true))}
            />
          </Switch>
          {charge && !canRemove && <Notice>You do not have permission to take GST off a bill.</Notice>}
          {!charge && (
            <Notice tone="warning" role="alert">
              GST was taken off by {bill.gstRemovedByName || "someone"}{bill.gstRemovedAt && ` on ${new Date(bill.gstRemovedAt).toLocaleString("en-IN")}`}. Reason: {bill.gstRemovedReason}.
              {" "}{GST_DUTY_REMINDER}
              {totals.totalPaise !== full && ` The stay would have been ${rupees(full)} with GST.`}
            </Notice>
          )}
        </div>
      )}
      {unticking && (
        <form onSubmit={untick} aria-label="Take GST off this bill">
          <Notice tone="warning">{GST_DUTY_REMINDER}</Notice>
          <Labeled as="div"><label><span>Why is GST being taken off?</span><input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label></Labeled>
          <Button type="submit">Take GST off</Button>{" "}
          <Button variant="secondary" type="button" onClick={() => { setUnticking(false); setMessage(""); }}>Keep GST</Button>
        </form>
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
          <Notice tone="warning">An issued bill is final. It gets the next number of this device and cannot be changed. To correct it later you will need a credit note.</Notice>
          {clockWarning && <Notice tone="error" role="alert">{clockWarning}</Notice>}
          <Button type="button" onClick={() => void issue(false)}>Yes, issue this bill</Button>{" "}
          {clockWarning && <Button variant="secondary" type="button" onClick={() => void issue(true)}>Issue anyway, the clock is right</Button>}{" "}
          <Button variant="secondary" type="button" onClick={() => { setConfirming(false); setClockWarning(""); }}>Not yet</Button>
        </div>
      )}
    </Card>
  );
}
