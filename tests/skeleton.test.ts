import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SkeletonDesk, SkeletonForm, SkeletonList, SkeletonTable } from "@/components/skeleton";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("skeleton placeholders", () => {
  it.each([
    ["a list", createElement(SkeletonList, { label: "Loading rooms…" }), "Loading rooms…"],
    ["a form", createElement(SkeletonForm, { fields: 3 }), "Loading…"],
    ["the calendar", createElement(SkeletonTable, { label: "Opening the calendar…" }), "Opening the calendar…"],
    ["the front desk", createElement(SkeletonDesk), "Opening the front desk…"],
  ])("%s tells a screen reader once what is happening, and hides the shapes from it", (_, element, message) => {
    const out = html(element);
    expect(out.match(/role="status"/g)).toHaveLength(1);
    expect(out).toContain('aria-busy="true"');
    expect(out.match(new RegExp(message.replace("…", "…"), "g"))).toHaveLength(1);
    // Everything except the message sits inside an aria-hidden wrapper.
    expect(out).toMatch(/<div aria-hidden="true">/);
    expect(out).toContain("skeleton");
  });

  it("fits the page: a list has as many rows as asked, a table as many cells", () => {
    expect(html(createElement(SkeletonList, { rows: 3 })).match(/<li>/g)).toHaveLength(3);
    expect(html(createElement(SkeletonTable, { rows: 2, columns: 3 })).match(/class="skeleton"/g)).toHaveLength(8);
  });

  it("stops moving when the person asks for less motion", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.skeleton\s*\{\s*animation: none/);
  });

  it("is used by the main sections, so no page falls back to a line of text", () => {
    const folders = ["", "admin", "hotel", "account", "desk", "login"];
    for (const f of folders) expect(statSync(path.join("src/app", f, "loading.tsx")).isFile(), f).toBe(true);
    const desk = readdirSync("src/app/desk").filter((n) => n.endsWith(".tsx")).map((n) => readFileSync(path.join("src/app/desk", n), "utf8")).join("\n");
    expect(desk).not.toContain("<p>Opening…</p>");
  });
});
