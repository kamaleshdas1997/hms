import { twMerge } from "tailwind-merge";

/**
 * Joins class names, leaving out the ones that are empty. When two classes set the same thing (`p-5` and `p-0`), the later
 * one wins, which Tailwind alone does not promise: it depends on the order in the style sheet.
 */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return twMerge(parts.filter(Boolean).join(" "));
}
