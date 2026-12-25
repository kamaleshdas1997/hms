"use client";

import { useEffect, useState } from "react";
import { issueBillOnDevice } from "@/local/bill-issue";
import { newId } from "@/local/ids";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { billPdf } from "@/shared/bill-pdf";
import { billLines, billTotals, chargesGst, GST_DUTY_REMINDER, gstChoiceProblem, rateWarnings, type BillRecord, type BillSnapshot } from "@/shared/bills";
import { totalsOf, type BookingRecord } from "@/shared/bookings";
import { rupees } from "@/shared/money";
import { balance, STATUS_LABEL } from "@/shared/payments";
import type { Data } from "./bookings";

const percent = (bp: number) => `${bp / 100}%`;

const FONTS = ["/fonts/DejaVuSans-subset.ttf", "/fonts/DejaVuSans-Bold-subset.ttf"];

/** The PDF of an issued bill, made on the device from what the bill said when it was issued. It works offline. */
function BillPdfLinks({ bill }: { bill: BillSnapshot }) {
  const [file, setFile] = useState<{ url: string; number: string } | null>(null);
  const [failed, setFailed] = useState(false);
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
        const pdf = await billPdf(bill, { regular: regular!, bold: bold! });
        made = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
        if (current) setFile({ url: made, number: bill.number });
      } catch {
        if (current) setFailed(true);
      }
    })();
    return () => { current = false; if (made) URL.revokeObjectURL(made); };
  }, [bill]);
  if (failed) return <p className="notice error" role="alert">The PDF could not be made on this device. Open the front desk once with the internet on, then try again.</p>;
  if (!file || file.number !== bill.number) return <p>Preparing the PDF…</p>;
  return (
    <p>
      <a href={file.url} target="_blank" rel="noopener" className="button">Open to print</a>{" "}
      <a href={file.url} download={`bill-${bill.number}.pdf`} className="button secondary">Download PDF</a>
    </p>
  );
}

/**
 * The bill of a stay, worked out from the prices, extra charges and GST rates saved on the booking. It is prepared on
 * the device, so it works offline. GST is charged unless it is taken off for this bill, which needs a permission and a reason.
 */
export function BillPanel({ booking, data }: { booking: BookingRecord; data: Data }) {
  const bill = data.bills.filter((b) => b.bookingId === booking.id && b.status !== "void").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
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

  if (!bill) {
    return (
      <section aria-label="Bill">
        <h3>Bill</h3>
        <p>No bill has been prepared for this stay yet.</p>
        {canCreate ? (
          <button type="button" onClick={() => void save({})}>Prepare bill</button>
        ) : (
          <p className="notice">You do not have permission to create bills.</p>
        )}
      </section>
    );
  }

  const charge = chargesGst(registered, bill);
  const totals = billTotals(booking, charge);
  const lines = billLines(booking, charge, (id) => data.rooms.find((r) => r.id === id)?.number ?? "?");
  const entries = data.payments.filter((p) => p.bookingId === booking.id);
  const bal = balance(totals.totalPaise, entries);
  const rule = data.gstRule;
  const warnings = registered && charge ? rateWarnings(booking, rule, data.brackets) : [];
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
    <section aria-label="Bill">
      <h3>{bill.status === "issued" ? `Bill ${bill.number} (issued)` : "Bill (draft)"}</h3>
      {bill.status === "issued" && (
        <p>Issued {bill.issuedAt ? new Date(bill.issuedAt).toLocaleString("en-IN") : ""}{bill.issuedByName && ` by ${bill.issuedByName}`}. An issued bill is final and cannot be changed; to correct it, cancel it with a credit note.</p>
      )}
      {bill.status === "issued" && bill.snapshot && <BillPdfLinks bill={bill.snapshot} />}
      {bill.gstCheck === "differs" && (
        <p className="notice warning" role="alert">
          The server worked out the GST for this stay differently{bill.gstDifference ? ` (it expected ${rupees(bill.gstDifference.expected.gstPaise)} GST and ${rupees(bill.gstDifference.expected.totalPaise)} in total; the bill says ${rupees(bill.gstDifference.issued.gstPaise)} and ${rupees(bill.gstDifference.issued.totalPaise)})` : ""}. The bill was not changed. Cancel it with a credit note and issue a corrected bill.
        </p>
      )}
      {bill.issueNote && <p className="notice warning" role="alert">{bill.issueNote}</p>}
      {waiting && <p className="notice">Not sent to the server yet.</p>}
      {message && <p className="notice error" role="alert">{message}</p>}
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
          <label className="switch">
            <span>Charge GST on this bill</span>
            <input
              type="checkbox" checked={charge} disabled={!editable || (charge && !canRemove)}
              onChange={(e) => (e.target.checked ? void save({ gstApplied: true, gstRemovedReason: "" }) : setUnticking(true))}
            />
          </label>
          {charge && !canRemove && <p className="notice">You do not have permission to take GST off a bill.</p>}
          {!charge && (
            <p className="notice warning" role="alert">
              GST was taken off by {bill.gstRemovedByName || "someone"}{bill.gstRemovedAt && ` on ${new Date(bill.gstRemovedAt).toLocaleString("en-IN")}`}. Reason: {bill.gstRemovedReason}.
              {" "}{GST_DUTY_REMINDER}
              {totals.totalPaise !== full && ` The stay would have been ${rupees(full)} with GST.`}
            </p>
          )}
        </div>
      )}
      {unticking && (
        <form onSubmit={untick} aria-label="Take GST off this bill">
          <p className="notice warning">{GST_DUTY_REMINDER}</p>
          <div className="field"><label><span>Why is GST being taken off?</span><input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label></div>
          <button type="submit">Take GST off</button>{" "}
          <button type="button" className="secondary" onClick={() => { setUnticking(false); setMessage(""); }}>Keep GST</button>
        </form>
      )}
      {warnings.map((w) => (
        <p key={`${w.chargedPaise}-${w.currentRateBp}`} className="notice warning" role="alert">
          {w.nights} {w.nights === 1 ? "night is" : "nights are"} charged {rupees(w.chargedPaise)} a night, which is above the limit for the lower rate. This bill uses {percent(w.currentRateBp)}; the {w.bracketName} rate for such prices is {percent(w.suggestedRateBp)}. Check the GST rate with your accountant.
        </p>
      ))}
      {editable && !confirming && (
        <p>
          <button type="button" onClick={() => setConfirming(true)}>Issue bill</button>{" "}
          <button type="button" className="secondary" onClick={() => void new Store(localDb()).remove("bills", bill.id)}>Throw away this draft</button>
        </p>
      )}
      {editable && confirming && (
        <div role="group" aria-label="Issue this bill">
          <p className="notice warning">An issued bill is final. It gets the next number of this device and cannot be changed. To correct it later you will need a credit note.</p>
          {clockWarning && <p className="notice error" role="alert">{clockWarning}</p>}
          <button type="button" onClick={() => void issue(false)}>Yes, issue this bill</button>{" "}
          {clockWarning && <button type="button" className="secondary" onClick={() => void issue(true)}>Issue anyway, the clock is right</button>}{" "}
          <button type="button" className="secondary" onClick={() => { setConfirming(false); setClockWarning(""); }}>Not yet</button>
        </div>
      )}
    </section>
  );
}
