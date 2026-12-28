"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import { Card } from "@/components/ui";
import { rupees } from "@/shared/money";
import { METHOD_LABEL } from "@/shared/payments";
import type { ReportData } from "@/shared/reports";

const config = { rupees: { label: "Amount", color: "var(--primary)" } } satisfies ChartConfig;

function Bars({ title, rows }: { title: string; rows: { name: string; rupees: number }[] }) {
  return (
    <Card as="figure" className="m-0 mb-0">
      <figcaption className="mb-3 text-sm font-semibold">{title}</figcaption>
      {/* The figures are in the table below, so the chart is only a picture of them. */}
      <ChartContainer config={config} className="h-48 w-full" aria-hidden="true">
        <BarChart accessibilityLayer={false} data={rows} margin={{ left: 0, right: 8 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="name" tickLine={false} axisLine={false} />
          <YAxis width={56} tickLine={false} axisLine={false} tickFormatter={(v: number) => (v >= 1000 ? `${v / 1000}k` : String(v))} />
          <ChartTooltip content={<ChartTooltipContent formatter={(v) => rupees(Math.round(Number(v) * 100))} />} />
          <Bar dataKey="rupees" fill="var(--color-rupees)" radius={4} />
        </BarChart>
      </ChartContainer>
      {/* The same figures as numbers, so nothing depends on seeing the chart. */}
      <table aria-label={title} className="mt-3 text-sm">
        <tbody>
          {rows.map((r) => <tr key={r.name}><th scope="row">{r.name}</th><td>{rupees(Math.round(r.rupees * 100))}</td></tr>)}
        </tbody>
      </table>
    </Card>
  );
}

/** Revenue by room type and money received by method, as pictures. The same figures are in the tables on the page. */
export function ReportCharts({ report }: { report: ReportData }) {
  const byType = report.byType.map((t) => ({ name: t.typeName, rupees: t.revenuePaise / 100 }));
  const byMethod = (["cash", "upi", "card"] as const).map((m) => ({ name: METHOD_LABEL[m], rupees: report.received.byMethod[m] / 100 }));
  if (report.revenuePaise === 0 && report.received.totalPaise === 0) return null;
  return (
    <section className="mb-6 grid gap-3 md:grid-cols-2" aria-label="Charts">
      <Bars title="Revenue by room type (before GST)" rows={byType} />
      <Bars title="Money received by method" rows={byMethod} />
    </section>
  );
}
