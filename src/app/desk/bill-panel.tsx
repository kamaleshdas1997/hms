"use client";

import { useState } from "react";
import { newId } from "@/local/ids";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { billLines, billTotals, chargesGst, GST_DUTY_REMINDER, gstChoiceProblem, rateWarnings, type BillRecord } from "@/shared/bills";
import { totalsOf, type BookingRecord } from "@/shared/bookings";
import { rupees } from "@/shared/money";
import { balance, STATUS_LABEL } from "@/shared/payments";
import type { Data } from "./bookings";

const percent = (bp: number) => `${bp / 100}%`;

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

  async function untick(event: React.FormEvent) {
    event.preventDefault();
    const problem = gstChoiceProblem(registered, { gstApplied: false, gstRemovedReason: reason }, canRemove);
    if (problem) return setMessage(problem);
    await save({ gstApplied: false, gstRemovedReason: reason.trim() });
    setUnticking(false); setReason(""); setMessage("");
  }

  return (
    <section aria-label="Bill">
      <h3>Bill {bill.status === "issued" ? "(issued)" : "(draft)"}</h3>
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
      {editable && <button type="button" className="secondary" onClick={() => void new Store(localDb()).remove("bills", bill.id)}>Throw away this draft</button>}
    </section>
  );
}
