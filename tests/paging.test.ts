import { describe, expect, it } from "vitest";
import { pageWindow, paginate } from "@/shared/paging";

const list = Array.from({ length: 53 }, (_, i) => i + 1);

describe("paginate", () => {
  it("gives the rows of a page and where they are in the list", () => {
    const p = paginate(list, 2, 10);
    expect(p.rows).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(p).toMatchObject({ page: 2, pages: 6, first: 11, last: 20, total: 53 });
  });
  it("shows the short last page", () => {
    expect(paginate(list, 6, 10)).toMatchObject({ rows: [51, 52, 53], first: 51, last: 53 });
  });
  it("keeps the page inside the list when the list gets shorter or the page is nonsense", () => {
    expect(paginate(list.slice(0, 12), 5, 10).page).toBe(2);
    expect(paginate(list, 0, 10).page).toBe(1);
    expect(paginate(list, Number.NaN, 10).page).toBe(1);
  });
  it("is one empty page for an empty list", () => {
    expect(paginate([], 1, 10)).toMatchObject({ rows: [], page: 1, pages: 1, first: 0, last: 0, total: 0 });
  });
});

describe("pageWindow", () => {
  it("lists every page when there are few", () => expect(pageWindow(2, 5)).toEqual([1, 2, 3, 4, 5]));
  it("leaves out pages far from the current one, never more than 7 entries", () => {
    expect(pageWindow(1, 20)).toEqual([1, 2, 3, 4, 5, null, 20]);
    expect(pageWindow(10, 20)).toEqual([1, null, 9, 10, 11, null, 20]);
    expect(pageWindow(20, 20)).toEqual([1, null, 16, 17, 18, 19, 20]);
    for (let pages = 1; pages < 40; pages++) for (let page = 1; page <= pages; page++) expect(pageWindow(page, pages).length).toBeLessThanOrEqual(7);
  });
});
