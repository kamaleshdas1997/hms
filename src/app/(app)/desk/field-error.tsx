import type { FieldErrors } from "@/shared/booking-validation";

/** The message under a field that is wrong. Empty while the field is fine. */
export function FieldError({ name, errors }: { name: string; errors: FieldErrors }) {
  return errors[name] ? <small id={`err-${name}`} role="alert" className="field-error !text-danger-700 font-medium">{errors[name]}</small> : null;
}

/** What the box itself carries: a mark for the screen reader, a link to its message, and the name the form uses to take the person to it. */
export const invalid = (name: string, errors: FieldErrors) => ({
  "data-field": name,
  "aria-invalid": errors[name] ? (true as const) : undefined,
  "aria-describedby": errors[name] ? `err-${name}` : undefined,
});

/** Takes the person to a field: into view, and focused. Waits a moment so that its message has been drawn. */
export function goToField(name: string): void {
  setTimeout(() => {
    const el = document.querySelector<HTMLElement>(`[data-field="${CSS.escape(name)}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  }, 60);
}
