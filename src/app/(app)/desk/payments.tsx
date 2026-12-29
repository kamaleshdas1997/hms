"use client";

import { useState } from "react";
import { newId } from "@/local/ids";
import { Store } from "@/local/store";
import { localDb } from "@/local/vault";
import { totalsOf, type BookingRecord } from "@/shared/bookings";
import { parseRupees, rupees } from "@/shared/money";
import { balance, canReverse, METHODS, METHOD_LABEL, STATUS_LABEL, type Method, type PaymentData, type PaymentRecord } from "@/shared/payments";
import { Button, Card, Chip, ConfirmDialog, Labeled, Notice, Segmented, Switch, TableScroll } from "@/components/ui";

const KIND: Record<PaymentData["kind"], string> = { payment: "Payment", refund: "Refund", reversal: "Reversal" };
const formatDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** A booking's money: the ledger, the balance worked out from it, and the ways to add to it. Nothing is edited or removed. */
export function PaymentsPanel({ booking, payments, canRecord, canRefund, today }: {
  booking: BookingRecord; payments: PaymentRecord[]; canRecord: boolean; canRefund: boolean; today: string;
}) {
  const entries = payments.filter((p) => p.bookingId === booking.id).sort((a, b) => (a.createdAt ?? a.updatedAt).localeCompare(b.createdAt ?? b.updatedAt));
  const total = totalsOf(booking).totalPaise;
  const bal = balance(total, entries);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [note, setNote] = useState("");
  const [sure, setSure] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");

  async function write(entry: Omit<PaymentData, "id" | "bookingId" | "recordedByName"> & { id?: string }) {
    const user = (await localDb().meta.get("user"))?.value as { name?: string } | undefined;
    await new Store(localDb()).save("payments", { ...entry, id: entry.id ?? newId(), bookingId: booking.id, recordedByName: user?.name ?? "" } as never);
  }
  async function addPayment(event: React.FormEvent) {
    event.preventDefault();
    const paise = parseRupees(amount);
    if (!paise) return setMessage("Enter the amount as rupees, like 500 or 500.50.");
    if (paise > Math.max(0, bal.duePaise) && !sure) return setMessage(`This is ${rupees(paise - Math.max(0, bal.duePaise))} more than what is due. Tick the box to record the extra as an advance.`);
    await write({ kind: "payment", amountPaise: paise, method, paidOn: today, note: note.trim(), reason: "" });
    setAmount(""); setNote(""); setSure(false); setMessage("Payment recorded.");
  }
  async function addRefund(event: React.FormEvent) {
    event.preventDefault();
    const paise = parseRupees(refundAmount);
    if (!paise) return setMessage("Enter the refund as rupees.");
    if (!reason.trim()) return setMessage("Give a reason for the refund.");
    if (paise > Math.max(0, bal.netPaidPaise)) return setMessage("A refund cannot be more than the money paid.");
    await write({ kind: "refund", amountPaise: paise, method, paidOn: today, note: "", reason: reason.trim() });
    setRefundAmount(""); setReason(""); setMessage("Refund recorded.");
  }

  return (
    <Card as="section" aria-label="Payments">
      <h3>Payments</h3>
      <table aria-label="Balance">
        <tbody>
          <tr><th scope="row">Total</th><td>{rupees(total)}</td></tr>
          <tr><th scope="row">Paid (after refunds)</th><td>{rupees(bal.netPaidPaise)}</td></tr>
          <tr><th scope="row">{bal.duePaise < 0 ? "Paid in advance" : "Still due"}</th><td>{rupees(Math.abs(bal.duePaise))}</td></tr>
          <tr><th scope="row">Status</th><td><Chip tone={bal.status === "paid" || bal.status === "overpaid" ? "good" : bal.status === "partly_paid" ? "warning" : "neutral"}>{STATUS_LABEL[bal.status].split(" (")[0]}</Chip></td></tr>
        </tbody>
      </table>
      {entries.length > 0 && (
        <TableScroll tabIndex={0}>
          <table aria-label="Payment entries">
            <thead><tr><th>Entry</th><th className="max-md:hidden">When</th><th className="max-md:hidden">Method</th><th>Amount</th><th /></tr></thead>
            <tbody>
              {entries.map((p) => {
                const undone = entries.some((x) => x.reversesId === p.id);
                return (
                  <tr key={p.id}>
                    <td>
                      <strong>{KIND[p.kind]}</strong>{undone && <> <Chip tone="neutral">Reversed</Chip></>}
                      <small className="block text-muted-foreground md:hidden">{formatDay(p.paidOn)} · {METHOD_LABEL[p.method]}</small>
                      <small className="block text-muted-foreground">{[p.note, p.reason, `by ${p.recordedByName || "someone"}`].filter(Boolean).join(" · ")}</small>
                    </td>
                    <td className="max-md:hidden">{formatDay(p.paidOn)}</td>
                    <td className="max-md:hidden">{METHOD_LABEL[p.method]}</td>
                    <td>{p.kind === "payment" ? "" : "− "}{rupees(p.amountPaise)}</td>
                    <td>
                      {(p.kind === "refund" ? canRefund : canRecord) && canReverse(p, entries) && (
                        <ConfirmDialog
                          trigger={<Button variant="secondary" type="button">Reverse {KIND[p.kind].toLowerCase()} of {rupees(p.amountPaise)}</Button>}
                          title="Reverse this entry?"
                          description={`A new entry cancels the ${KIND[p.kind].toLowerCase()} of ${rupees(p.amountPaise)}. The original stays in the ledger.`}
                          confirmLabel="Yes, reverse it"
                          onConfirm={() => void write({ kind: "reversal", amountPaise: p.amountPaise, method: p.method, paidOn: today, note: "Reverses an entry", reason: "", reversesId: p.id })}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}
      {message && <Notice role="status">{message}</Notice>}
      <div className="mt-5 grid gap-5 md:grid-cols-2 md:items-start">
      {canRecord && (
        <form onSubmit={addPayment} aria-label="Record a payment" className="rounded-lg border border-line p-4">
          <Labeled as="div"><label><span>Payment amount (₹)</span><input value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value)} /></label></Labeled>
          <Segmented label="Paid by" value={method} onChange={setMethod} options={METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))} />
          <Labeled as="div"><label><span>Note</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label></Labeled>
          <Switch><span>Record any extra as an advance</span><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /></Switch>
          <Button type="submit">Record payment</Button>
        </form>
      )}
      {canRefund && (
        <form onSubmit={addRefund} aria-label="Record a refund" className="rounded-lg border border-line p-4">
          <Labeled as="div"><label><span>Refund amount (₹)</span><input value={refundAmount} inputMode="decimal" onChange={(e) => setRefundAmount(e.target.value)} /></label></Labeled>
          <Labeled as="div"><label><span>Reason for the refund</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label></Labeled>
          <Button variant="secondary" type="submit">Record refund</Button>
        </form>
      )}
      </div>
    </Card>
  );
}
