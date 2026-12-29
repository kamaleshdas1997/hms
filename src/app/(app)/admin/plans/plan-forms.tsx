"use client";

import { useActionState } from "react";
import { plansAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import { useSavedToast } from "@/components/use-saved-toast";
import { PLAN_FEATURES, type PlanRecord } from "@/shared/plans";
import { rupees } from "@/shared/money";
import type { InvoiceView, SubscriptionChangeView, SubscriptionView } from "@/server/plans";
import { Button, Card, Chip, FormSheet, Labeled, List, Switch } from "@/components/ui";

interface HotelRow { id: string; name: string; subscription: SubscriptionView | null; history: SubscriptionChangeView[] }

function Act({ children, label, card = false }: { children: React.ReactNode; label: string; card?: boolean }) {
  const [state, action] = useActionState(plansAction, {});
  useSavedToast(typeof state.done === "number" ? state.done : undefined);
  const body = (
    <>
      <FormError message={state.error} />
      {children}
    </>
  );
  return card ? (
    <Card as="form" action={action} aria-label={label}>
      {body}
    </Card>
  ) : (
    <form action={action} aria-label={label}>
      {body}
    </form>
  );
}

const paise = (value: number | null) => (value === null ? "" : String(value / 100));
const limit = (value: number | null) => (value === null ? "no limit" : String(value));

export function PlanForms({ plans, hotels, invoices }: { plans: PlanRecord[]; hotels: HotelRow[]; invoices: InvoiceView[] }) {
  return (
    <>
      <h2>Plans</h2>
      <p>Leave a limit empty for no limit, and the price empty for a price agreed with each hotel.</p>
      <div className="mb-6 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {plans.map((p) => (
        <Card key={p.code} as="article" className="mb-0 flex flex-col gap-3" aria-label={`${p.name} plan`}>
          <div className="flex items-start justify-between gap-2">
            <h3 className="m-0">{p.name}</h3>
            <Chip tone="neutral">{p.pricePaise === null ? "By agreement" : `${rupees(p.pricePaise)} a month`}</Chip>
          </div>
          <ul className="m-0 list-none p-0 text-sm text-muted-foreground">
            <li>Rooms: {limit(p.roomLimit)}</li>
            <li>Staff: {limit(p.staffLimit)}</li>
            <li>Reports: {p.reportMonths === null ? "all history" : `${p.reportMonths} months`}</li>
            {p.trialDays ? <li>Trial: {p.trialDays} days</li> : null}
          </ul>
          <FormSheet trigger={<Button variant="secondary" className="mt-auto">Edit {p.name}</Button>} title={`Edit ${p.name}`} description="Prices, limits and features are data. A change is for the future.">
        <Act label={`Plan ${p.name}`}>
          <input type="hidden" name="do" value="plan" />
          <input type="hidden" name="code" value={p.code} />
          <Field label={`Name (${p.code})`} name="name" defaultValue={p.name} maxLength={40} />
          <Field label={`Price per month, ₹ (${p.code})`} name="price" inputMode="decimal" defaultValue={paise(p.pricePaise)} required={false} />
          <Field label={`Trial days (${p.code})`} name="trialDays" type="number" min="1" defaultValue={p.trialDays ?? ""} required={false} />
          <Field label={`Room limit (${p.code})`} name="roomLimit" type="number" min="1" defaultValue={p.roomLimit ?? ""} required={false} />
          <Field label={`Staff limit (${p.code})`} name="staffLimit" type="number" min="1" defaultValue={p.staffLimit ?? ""} required={false} />
          <Field label={`Months of report history (${p.code})`} name="reportMonths" type="number" min="1" defaultValue={p.reportMonths ?? ""} required={false} />
          <Field label={`Days of grace after the plan ends (${p.code})`} name="graceDays" type="number" min="0" max="90" defaultValue={p.graceDays} />
          {PLAN_FEATURES.map((f) => (
            <Switch key={f.code}><span>{f.label} ({p.code})</span><input type="checkbox" name="features" value={f.code} defaultChecked={p.features.includes(f.code)} /></Switch>
          ))}
          <SubmitButton variant="secondary">Save {p.name}</SubmitButton>
        </Act>
          </FormSheet>
        </Card>
      ))}
      </div>

      <h2>Hotels</h2>
      <List>
        {hotels.map((h) => (
          <li key={h.id}>
            <div>
              <strong>{h.name}</strong>
              {h.subscription && (
                <span>
                  {h.subscription.terms.planName}{h.subscription.terms.custom ? " (own terms)" : ""} from {h.subscription.startedOn}
                  {h.subscription.endsOn ? ` to ${h.subscription.endsOn}` : ", no end date"}. Rooms: {limit(h.subscription.terms.roomLimit)}, staff: {limit(h.subscription.terms.staffLimit)},
                  reports: {h.subscription.terms.reportMonths === null ? "all history" : `${h.subscription.terms.reportMonths} months`},
                  price: {h.subscription.terms.pricePaise === null ? "by agreement" : `${rupees(h.subscription.terms.pricePaise)} a month`}.
                </span>
              )}
              <details>
                <summary>History of {h.name}</summary>
                <ul>
                  {h.history.map((c) => <li key={c.id}>{c.changedAt.slice(0, 10)}: {c.terms.planName} from {c.startsOn}{c.endsOn ? ` to ${c.endsOn}` : ""}{c.note ? `. ${c.note}` : ""}</li>)}
                </ul>
              </details>
            </div>
            <Act label={`Change plan of ${h.name}`}>
              <input type="hidden" name="do" value="hotel-plan" />
              <input type="hidden" name="hotelId" value={h.id} />
              <Labeled as="div">
                <label><span>Plan for {h.name}</span>
                  <select name="planCode" defaultValue={h.subscription?.terms.planCode}>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select>
                </label>
              </Labeled>
              <Field label={`Starts on (${h.name})`} name="startsOn" type="date" />
              <Field label={`Ends on, if it ends (${h.name})`} name="endsOn" type="date" required={false} />
              <details>
                <summary>Own price and limits (Enterprise only)</summary>
                <Field label={`Agreed price per month, ₹ (${h.name})`} name="price" inputMode="decimal" required={false} defaultValue={paise(h.subscription?.overrides.pricePaise ?? null)} />
                <Field label={`Agreed room limit (${h.name})`} name="roomLimit" type="number" min="1" required={false} defaultValue={h.subscription?.overrides.roomLimit ?? ""} />
                <Field label={`Agreed staff limit (${h.name})`} name="staffLimit" type="number" min="1" required={false} defaultValue={h.subscription?.overrides.staffLimit ?? ""} />
                <Field label={`Agreed months of reports (${h.name})`} name="reportMonths" type="number" min="1" required={false} defaultValue={h.subscription?.overrides.reportMonths ?? ""} />
              </details>
              <Field label={`Note (${h.name})`} name="note" maxLength={300} required={false} />
              <SubmitButton variant="secondary">Change plan of {h.name}</SubmitButton>
            </Act>
          </li>
        ))}
      </List>

      <h2>Invoices</h2>
      <p>No payment gateway yet: mark an invoice paid by hand when the money arrives.</p>
      <Act label="Make an invoice" card>
        <input type="hidden" name="do" value="invoice-new" />
        <Labeled as="div">
          <label><span>Hotel</span><select name="hotelId">{hotels.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
        </Labeled>
        <Field label="Period starts" name="periodStart" type="date" />
        <Field label="Period ends" name="periodEnd" type="date" />
        <Field label="Amount, ₹ (empty for the hotel's monthly price)" name="amount" inputMode="decimal" required={false} />
        <SubmitButton>Make invoice</SubmitButton>
      </Act>
      <List aria-label="Invoices">
        {invoices.map((i) => (
          <li key={i.id}>
            <div>
              <strong>{i.hotelName}: {rupees(i.amountPaise)}, {i.status}</strong>
              <span>{i.periodStart} to {i.periodEnd}, {i.planCode} plan{i.paidOn ? `. Paid ${i.paidOn}${i.paidNote ? `: ${i.paidNote}` : ""}` : ""}</span>
            </div>
            {i.status === "due" && (
              <>
                <Act label={`Mark invoice of ${i.hotelName} ${i.periodStart} paid`}>
                  <input type="hidden" name="do" value="invoice-paid" />
                  <input type="hidden" name="id" value={i.id} />
                  <Field label={`Paid on (${i.periodStart})`} name="paidOn" type="date" />
                  <Field label={`How it was paid (${i.periodStart})`} name="note" maxLength={200} required={false} />
                  <SubmitButton variant="secondary">Mark paid</SubmitButton>
                </Act>
                <Act label={`Cancel invoice of ${i.hotelName} ${i.periodStart}`}>
                  <input type="hidden" name="do" value="invoice-void" />
                  <input type="hidden" name="id" value={i.id} />
                  <SubmitButton variant="secondary">Cancel invoice</SubmitButton>
                </Act>
              </>
            )}
          </li>
        ))}
      </List>
    </>
  );
}
