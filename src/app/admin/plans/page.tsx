import type { Metadata } from "next";
import { NoAccess, Shell } from "@/components/shell";
import { listHotels } from "@/server/hotels";
import { getSubscription, listInvoices, listPlanChanges, listPlans } from "@/server/plans";
import { requireActor } from "@/server/request";
import { PlanForms } from "./plan-forms";

export const metadata: Metadata = { title: "Plans and invoices" };

export default async function PlansPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <Shell actor={actor}><NoAccess /></Shell>;
  const [plans, hotels, invoices] = await Promise.all([listPlans(actor), listHotels(actor), listInvoices(actor)]);
  const rows = await Promise.all(hotels.map(async (h) => ({ id: h.id, name: h.name, subscription: await getSubscription(actor, h.id), history: await listPlanChanges(actor, h.id) })));
  return (
    <Shell actor={actor}>
      <h1>Plans and invoices</h1>
      <p>
        Prices, limits and features are data: change them here, no code needed. A price change is for the future. Invoices
        already made keep their amount, and a hotel&apos;s history keeps the terms it was moved to. The prices are placeholders until
        the real ones are decided.
      </p>
      <PlanForms plans={plans} hotels={rows} invoices={invoices} />
    </Shell>
  );
}
