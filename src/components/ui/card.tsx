import type { ComponentProps, ElementType } from "react";
import { cx } from "./cx";

type CardProps<T extends ElementType> = { as?: T } & Omit<ComponentProps<T>, "as">;

/**
 * A white panel with a hairline border. It can be another element, such as `<Card as="form" action={…}>`. A heading
 * directly inside it sits at the top with no extra space above.
 */
export function Card<T extends ElementType = "div">({ as, className, ...props }: CardProps<T>) {
  const Tag: ElementType = as ?? "div";
  return (
    <Tag
      {...props}
      className={cx(
        "mb-5 min-w-0 rounded-xl border border-line bg-surface p-5 shadow-card last:mb-0 [&>h2:first-child]:mt-0 [&>h3:first-child]:mt-0",
        className as string | undefined,
      )}
    />
  );
}
