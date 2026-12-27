import type { Metadata } from "next";
import { NoAccess } from "@/components/shell";
import { listBrackets } from "@/server/gst";
import { requireActor } from "@/server/request";
import { GstForms } from "./gst-forms";

export const metadata: Metadata = { title: "GST brackets" };

export default async function GstPage() {
  const actor = await requireActor();
  if (!actor.isSuperUser) return <NoAccess />;
  const { brackets, rule } = await listBrackets(actor);
  return (
    <>
      <h1>GST brackets</h1>
      <p>
        Rates are data. A change is a new rate with a start date: earlier rates stay, so bills already issued
        keep theirs. A bracket in use is retired, never erased.
      </p>
      <GstForms brackets={brackets} rule={rule} />
    </>
  );
}
