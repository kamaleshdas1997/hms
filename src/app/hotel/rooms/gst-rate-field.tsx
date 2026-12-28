import type { ComponentProps } from "react";
import { Field } from "@/components/form";
import { rupees, USUAL_GST } from "@/shared/money";

const HINT = `Usually ${USUAL_GST.belowBp / 100}% up to ${rupees(USUAL_GST.thresholdPaise)} a night and ${USUAL_GST.aboveBp / 100}% above. Type the rate your accountant gives you.`;

/** The GST rate of a room, typed by the owner. */
export function GstRateField(props: Pick<ComponentProps<typeof Field>, "value" | "defaultValue" | "onChange">) {
  return <Field label="GST rate (%)" name="gstRate" inputMode="decimal" hint={HINT} {...props} />;
}
