"use client";

import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/shadcn/sheet";

/** A side panel for a create or edit form: `<FormSheet trigger={<Button>Add</Button>} title="Add a room">…</FormSheet>`. */
export function FormSheet({
  trigger, title, description, children, wide = false,
}: { trigger: ReactNode; title: string; description?: string; children: ReactNode; wide?: boolean }) {
  return (
    <Sheet>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent className={wide ? "w-full overflow-y-auto sm:max-w-2xl" : "w-full overflow-y-auto sm:max-w-lg"}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className={description ? undefined : "sr-only"}>{description ?? title}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
