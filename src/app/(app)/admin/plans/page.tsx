import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { scopeOf } from "@/server/auth";
import { readTogether } from "@/server/db";
import { NoAccess } from "@/components/shell";
import { listHotels } from "@/server/hotels";
import { listInvoices, listPlanOverview, listPlans } from "@/server/plans";
import { requireActor } from "@/server/request";
import { PlanForms } from "./plan-forms";

export const metadata: Metadata = { title: "Plans and invoices" };

export default async function PlansPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <NoAccess />;
  const { plans, hotels, invoices, overview } = await readTogether(scopeOf(actor), async () => {
    const [plans, hotels, invoices] = await Promise.all([listPlans(actor), listHotels(actor), listInvoices(actor)]);
    return { plans, hotels, invoices, overview: await listPlanOverview(actor, hotels.map((h) => h.id)) };
  });
  const rows = hotels.map((h) => ({ id: h.id, name: h.name, ...overview.get(h.id)! }));
  return (
    <>
      <PageHeader
        title="Plans and invoices"
        description="Prices, limits and features are data: change them here, no code needed. A price change is for the future. Invoices already made keep their amount, and a hotel's history keeps the terms it was moved to. The prices are placeholders until the real ones are decided."
      />
      <PlanForms plans={plans} hotels={rows} invoices={invoices} />
    </>
  );
}
