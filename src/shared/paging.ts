export const PAGE_SIZES = [10, 25, 50] as const;
export const DEFAULT_PAGE_SIZE = 10;

export interface Paged<T> {
  rows: T[];
  /** The page shown, from 1: never beyond the last page, even when the list got shorter. */
  page: number;
  pages: number;
  /** The 1-based numbers of the first and last row shown, both 0 when the list is empty. */
  first: number;
  last: number;
  total: number;
}

export function paginate<T>(all: readonly T[], page: number, size: number): Paged<T> {
  const total = all.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const start = (current - 1) * size;
  const rows = all.slice(start, start + size);
  return { rows, page: current, pages, total, first: rows.length ? start + 1 : 0, last: start + rows.length };
}

/**
 * The page numbers to show: the first, the last, and the ones around the current page, with `null` where pages are left out.
 * Always at most 7 entries, so the row does not grow on a phone.
 */
export function pageWindow(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, null, pages];
  if (page >= pages - 3) return [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages];
  return [1, null, page - 1, page, page + 1, null, pages];
}
