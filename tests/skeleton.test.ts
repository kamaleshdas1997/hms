import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SkeletonAuth, SkeletonCards, SkeletonDesk, SkeletonForm, SkeletonHome, SkeletonList, SkeletonPanel, SkeletonTable } from "@/components/skeleton";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("skeleton placeholders", () => {
  it.each([
    ["a list", createElement(SkeletonList, { label: "Loading rooms…" }), "Loading rooms…"],
    ["a form", createElement(SkeletonForm, { fields: 3 }), "Loading…"],
    ["the calendar", createElement(SkeletonTable, { label: "Opening the calendar…" }), "Opening the calendar…"],
    ["the front desk", createElement(SkeletonDesk), "Opening the front desk…"],
    ["Home", createElement(SkeletonHome, { label: "Opening your hotel…" }), "Opening your hotel…"],
    ["a card page", createElement(SkeletonCards, { label: "Opening plans…" }), "Opening plans…"],
    ["a sign-in page", createElement(SkeletonAuth, { label: "Loading…" }), "Loading…"],
    ["Today", createElement(SkeletonPanel, { kind: "today", label: "Opening Today…" }), "Opening Today…"],
    ["room status", createElement(SkeletonPanel, { kind: "tiles", label: "Opening room status…" }), "Opening room status…"],
    ["reports", createElement(SkeletonPanel, { kind: "report", label: "Opening reports…" }), "Opening reports…"],
    ["a booking", createElement(SkeletonPanel, { kind: "booking", label: "Opening the booking…" }), "Opening the booking…"],
  ])("%s tells a screen reader once what is happening, and hides the shapes from it", (_, element, message) => {
    const out = html(element);
    expect(out.match(/role="status"/g)).toHaveLength(1);
    expect(out).toContain('aria-busy="true"');
    expect(out.match(new RegExp(message.replace("…", "…"), "g"))).toHaveLength(1);
    // Everything except the message sits inside an aria-hidden wrapper.
    expect(out).toMatch(/<div aria-hidden="true">/);
    expect(out).toContain('data-slot="skeleton"');
  });

  it("fits the page: a table page has a row of shapes for every row asked, the calendar a shape for every cell", () => {
    const shapes = (el: Parameters<typeof renderToStaticMarkup>[0]) => html(el).match(/data-slot="skeleton"/g)?.length ?? 0;
    expect(shapes(createElement(SkeletonList, { rows: 8, columns: 4 }))).toBeGreaterThan(shapes(createElement(SkeletonList, { rows: 3, columns: 4 })));
    expect(shapes(createElement(SkeletonTable, { rows: 2, columns: 3 }))).toBeGreaterThanOrEqual(12);
  });

  it("stops moving when the person asks for less motion", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{[^}]*animation-duration: \.01ms/);
  });

  it("is used by the main sections, so no page falls back to a line of text", () => {
    const folders = [
      "", "admin", "admin/hotels/new", "admin/plans", "admin/app", "admin/permissions", "hotel", "hotel/rooms", "hotel/rooms/[id]", "hotel/managers",
      "hotel/plan", "hotel/history", "hotel/settings", "hotel/permissions", "account", "desk", "login", "forgot-password", "reset-password",
      "change-password",
    ];
    // Admin, hotel and desk sit in the (app) group, which gives them one menu that stays while they load.
    const inMenu = (f: string) => (/^(admin|hotel|desk)(\/|$)/.test(f) ? `(app)/${f}` : f);
    for (const f of folders) expect(statSync(path.join("src/app", inMenu(f), "loading.tsx")).isFile(), f).toBe(true);
    const desk = readdirSync("src/app/(app)/desk").filter((n) => n.endsWith(".tsx")).map((n) => readFileSync(path.join("src/app/(app)/desk", n), "utf8")).join("\n");
    expect(desk).not.toContain("<p>Opening…</p>");
  });
});
