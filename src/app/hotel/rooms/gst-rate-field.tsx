import type { ComponentProps } from "react";
import { Field } from "@/components/form";

/** The GST rate of a room, typed by the owner. */
export function GstRateField(props: Pick<ComponentProps<typeof Field>, "value" | "defaultValue" | "onChange">) {
  return <Field label="GST rate (%)" name="gstRate" inputMode="decimal" {...props} />;
}
