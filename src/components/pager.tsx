"use client";

import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "@/components/shadcn/pagination";
import { PAGE_SIZES, pageWindow, type Paged } from "@/shared/paging";

/** "Showing 11 to 20 of 53", a choice of rows per page, and the shadcn pagination under a long list. Nothing shows for a short one. */
export function Pager({ paged, size, onPage, onSize, what = "rows" }: { paged: Paged<unknown>; size: number; onPage: (page: number) => void; onSize: (size: number) => void; what?: string }) {
  if (paged.total <= PAGE_SIZES[0]) return null;
  return (
    <div className="mt-4 flex flex-col items-center gap-3 md:flex-row md:justify-between">
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
        <span role="status">Showing {paged.first} to {paged.last} of {paged.total} {what}</span>
        <label className="flex items-center gap-2">
          <span>Per page</span>
          <select aria-label="Rows per page" value={size} onChange={(e) => onSize(Number(e.target.value))} className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground">
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      {paged.pages > 1 && (
        <Pagination className="mx-0 w-auto">
          <PaginationContent>
            <PaginationItem><PaginationPrevious disabled={paged.page === 1} onClick={() => onPage(paged.page - 1)} /></PaginationItem>
            {pageWindow(paged.page, paged.pages).map((n, i) => (
              <PaginationItem key={n ?? `gap${i}`}>
                {n === null ? <PaginationEllipsis /> : <PaginationLink isActive={n === paged.page} aria-label={`Page ${n}`} onClick={() => onPage(n)}>{n}</PaginationLink>}
              </PaginationItem>
            ))}
            <PaginationItem><PaginationNext disabled={paged.page === paged.pages} onClick={() => onPage(paged.page + 1)} /></PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </div>
  );
}
