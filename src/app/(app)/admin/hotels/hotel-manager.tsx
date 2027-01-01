"use client";

import { useActionState, useState } from "react";
import { adminHotelDetailsAction, plansAction } from "@/app/actions";
import { Field, FormError, SubmitButton } from "@/components/form";
import { ResetTwoStep } from "@/components/reset-two-step";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import { Chip, Labeled, Switch } from "@/components/ui";
import { useSavedToast } from "@/components/use-saved-toast";
import type { HotelDetails } from "@/server/hotels";
import type { SubscriptionChangeView, SubscriptionView } from "@/server/plans";
import { rupees } from "@/shared/money";
import { STATES } from "@/shared/hotel-profile";
import type { PlanRecord } from "@/shared/plans";
import { HotelActions } from "./hotel-actions";

const limit = (value: number | null) => (value === null ? "no limit" : String(value));
const paise = (value: number | null) => (value === null ? "" : String(value / 100));

/** What a hotel's plan is today: the terms it runs on, which may be its own. */
function PlanSummary({ subscription }: { subscription: SubscriptionView | null }) {
  if (!subscription) return <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted-foreground">This hotel has no plan yet. Choose one below.</p>;
  const t = subscription.terms;
  return (
    <dl className="m-0 grid grid-cols-2 gap-3 rounded-xl border border-line bg-card p-4 text-sm shadow-sm sm:grid-cols-3">
      <div><dt className="text-xs text-muted-foreground">Plan</dt><dd className="m-0 font-semibold">{t.planName} {t.custom && <Chip tone="neutral">Own terms</Chip>}</dd></div>
      <div><dt className="text-xs text-muted-foreground">From</dt><dd className="m-0 font-semibold">{subscription.startedOn}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Until</dt><dd className="m-0 font-semibold">{subscription.endsOn ?? "No end date"}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Price</dt><dd className="m-0 font-semibold">{t.pricePaise === null ? "By agreement" : `${rupees(t.pricePaise)} a month`}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Rooms / staff</dt><dd className="m-0 font-semibold">{limit(t.roomLimit)} / {limit(t.staffLimit)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Report history</dt><dd className="m-0 font-semibold">{t.reportMonths === null ? "All of it" : `${t.reportMonths} months`}</dd></div>
    </dl>
  );
}

function PlanTab({ hotelId, subscription, history, plans, today }: { hotelId: string; subscription: SubscriptionView | null; history: SubscriptionChangeView[]; plans: PlanRecord[]; today: string }) {
  const [state, action] = useActionState(plansAction, {});
  useSavedToast(typeof state.done === "number" ? state.done : undefined);
  return (
    <div className="flex flex-col gap-5">
      <PlanSummary subscription={subscription} />
      <form action={action} aria-label="Change plan">
        <h3 className="mt-0">Change the plan</h3>
        <FormError message={state.error} />
        <input type="hidden" name="do" value="hotel-plan" />
        <input type="hidden" name="hotelId" value={hotelId} />
        <Labeled as="div">
          <label>
            <span>Plan</span>
            <select name="planCode" defaultValue={subscription?.terms.planCode}>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select>
          </label>
        </Labeled>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field label="Starts on" name="startsOn" type="date" defaultValue={today} />
          <Field label="Ends on, if it ends" name="endsOn" type="date" required={false} defaultValue={subscription?.endsOn ?? ""} />
        </div>
        <details className="mb-4 rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">Own price and limits (Enterprise only)</summary>
          <div className="mt-3 grid gap-x-4 sm:grid-cols-2">
            <Field label="Agreed price per month, ₹" name="price" inputMode="decimal" required={false} defaultValue={paise(subscription?.overrides.pricePaise ?? null)} />
            <Field label="Agreed room limit" name="roomLimit" type="number" min="1" required={false} defaultValue={subscription?.overrides.roomLimit ?? ""} />
            <Field label="Agreed staff limit" name="staffLimit" type="number" min="1" required={false} defaultValue={subscription?.overrides.staffLimit ?? ""} />
            <Field label="Agreed months of reports" name="reportMonths" type="number" min="1" required={false} defaultValue={subscription?.overrides.reportMonths ?? ""} />
          </div>
        </details>
        <Field label="Note, kept in the history" name="note" maxLength={300} required={false} />
        <SubmitButton>Change plan</SubmitButton>
      </form>
      {history.length > 0 && (
        <section aria-label="History of plans">
          <h3 className="mt-0">History</h3>
          <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-xl border border-line p-0 text-sm">
            {history.map((c) => (
              <li key={c.id} className="px-4 py-2.5">
                <strong>{c.terms.planName}</strong> from {c.startsOn}{c.endsOn ? ` to ${c.endsOn}` : ""}
                <span className="block text-xs text-muted-foreground">Changed {c.changedAt.slice(0, 10)}{c.note ? `. ${c.note}` : ""}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function DetailsTab({ details, owners }: { details: HotelDetails; owners: string }) {
  const [state, action] = useActionState(adminHotelDetailsAction, {});
  useSavedToast(typeof state.done === "number" ? state.done : undefined);
  const [registered, setRegistered] = useState(details.gstRegistered);
  return (
    <form action={action} aria-label="Hotel details">
      <FormError message={state.error} />
      <input type="hidden" name="hotelId" value={details.id} />
      <p className="mt-0 text-sm text-muted-foreground">Owner: {owners || "none"}. The owner can change these too, on their Hotel details page.</p>
      <Field label="Hotel name" name="name" defaultValue={details.name} maxLength={120} />
      <Field label="Address" name="address" defaultValue={details.address ?? ""} required={false} maxLength={300} />
      <Labeled as="div">
        <label>
          <span>State</span>
          <select name="state" defaultValue={details.state ?? ""}>
            <option value="">Not set</option>
            {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </Labeled>
      <Switch>
        <span>Registered for GST</span>
        <input type="checkbox" role="switch" name="gstRegistered" checked={registered} onChange={(e) => setRegistered(e.target.checked)} />
      </Switch>
      <Field label="GSTIN" name="gstin" defaultValue={details.gstin ?? ""} required={registered} maxLength={15} hint={registered ? "15 letters and numbers, like 29ABCDE1234F1Z5." : "Not needed while the hotel is not GST registered."} />
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label="Website" name="website" type="url" defaultValue={details.website ?? ""} required={false} />
        <Field label="Hotel email" name="contactEmail" type="email" defaultValue={details.contactEmail ?? ""} required={false} />
        <Field label="Currency" name="currency" defaultValue={details.currency} maxLength={3} />
        <Field label="Time zone" name="timeZone" defaultValue={details.timeZone} hint="Like Asia/Kolkata." />
        <Field label="Check-in time" name="checkInTime" type="time" defaultValue={details.checkInTime} />
        <Field label="Checkout time" name="checkOutTime" type="time" defaultValue={details.checkOutTime} />
      </div>
      <SubmitButton>Save details</SubmitButton>
    </form>
  );
}

/**
 * Everything the app owner does for one hotel, in one panel: its plan, its details, and its access (suspend it, open it for
 * support, reset an owner's two-step login). Opened from the Hotels list.
 */
export function HotelManager({ hotel, details, subscription, history, plans, today }: {
  hotel: { id: string; name: string; suspended: boolean; provisioning?: boolean; schemaName?: string; owners: string; ownerList: { id: string; name: string; hasTwoStep: boolean }[] };
  details: HotelDetails;
  subscription: SubscriptionView | null;
  history: SubscriptionChangeView[];
  plans: PlanRecord[];
  today: string;
}) {
  return (
    <Tabs defaultValue="plan">
      <TabsList className="mb-4 w-full">
        <TabsTrigger value="plan">Plan</TabsTrigger>
        <TabsTrigger value="details">Details</TabsTrigger>
        <TabsTrigger value="access">Access</TabsTrigger>
      </TabsList>
      <TabsContent value="plan"><PlanTab hotelId={hotel.id} subscription={subscription} history={history} plans={plans} today={today} /></TabsContent>
      <TabsContent value="details"><DetailsTab details={details} owners={hotel.owners} /></TabsContent>
      <TabsContent value="access">
        <HotelActions id={hotel.id} name={hotel.name} suspended={hotel.suspended} provisioning={hotel.provisioning} />
        {hotel.schemaName && <p className="mt-4 text-sm text-muted-foreground">Data schema: <code>{hotel.schemaName}</code> (fixed once the hotel is made)</p>}
        <div className="mt-6"><ResetTwoStep people={hotel.ownerList} /></div>
      </TabsContent>
    </Tabs>
  );
}
