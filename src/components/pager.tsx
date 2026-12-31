"use client";

import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from "@/components/shadcn/pagination";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/shadcn/select";
import { cn } from "@/lib/utils";
import { PAGE_SIZES, type Paged } from "@/shared/paging";

/** Previous and Next: two separate buttons with an edge and a soft shadow. They dim when there is no page that way. */
const EDGE = "h-9 rounded-lg border border-border bg-card px-3.5 text-sm font-medium text-foreground shadow-xs transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary disabled:pointer-events-none disabled:opacity-40 max-sm:size-9 max-sm:justify-center max-sm:px-0";

/**
 * Under a list: "Showing 1 to 10 of 53 bookings", a choice of rows per page, and on the right Previous, the page number the person
 * is on (plain text, no circle), and Next. They are always there for a list that has rows; Previous and Next dim when there is no page that way.
 */
export function Pager({ paged, size, onPage, onSize, what = "rows", className }: { paged: Paged<unknown>; size: number; onPage: (page: number) => void; onSize: (size: number) => void; what?: string; className?: string }) {
  if (paged.total === 0) return null;
  return (
    <div className={cn("mt-4 flex flex-col items-center gap-3 md:flex-row md:justify-between", className)}>
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
        <span role="status">
          Showing <strong className="font-semibold text-foreground tabular-nums">{paged.first}</strong> to <strong className="font-semibold text-foreground tabular-nums">{paged.last}</strong> of{" "}
          <strong className="font-semibold text-foreground tabular-nums">{paged.total}</strong> {what}
        </span>
        <span className="flex items-center gap-2">
          Per page
          <Select value={String(size)} onValueChange={(value) => onSize(Number(value))}>
            <SelectTrigger size="sm" aria-label="Rows per page" className="h-9 w-[4.75rem] rounded-full border-border bg-card px-3 text-foreground shadow-xs hover:border-primary/40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {PAGE_SIZES.map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
            </SelectContent>
          </Select>
        </span>
      </div>
      {/* Always there, on the right: Previous, the page the person is on, and Next. With one page, both buttons are dimmed. */}
      <Pagination className="mx-0 w-auto">
        {/* The page styles put bullets on lists: none here. */}
        <PaginationContent className="m-0 list-none items-center gap-2 p-0 [&>li]:list-none">
          <PaginationItem><PaginationPrevious className={EDGE} disabled={paged.page === 1} onClick={() => onPage(paged.page - 1)} /></PaginationItem>
          <PaginationItem>
            <span aria-current="page" className="min-w-6 px-1 text-center text-sm font-semibold tabular-nums text-foreground">
              {paged.page}
              <span className="sr-only"> of {paged.pages}</span>
            </span>
          </PaginationItem>
          <PaginationItem><PaginationNext className={EDGE} disabled={paged.page === paged.pages} onClick={() => onPage(paged.page + 1)} /></PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}
