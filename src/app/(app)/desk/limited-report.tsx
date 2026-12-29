"use client";

import { BedDouble, HandCoins, Hourglass, Moon } from "lucide-react";
import { Chip, PageHeader, StatCard, StatGrid, TableScroll, type ChipTone } from "@/components/ui";
import { rupees } from "@/shared/money";
import { METHOD_LABEL } from "@/shared/payments";
import type { LimitedReport } from "@/shared/reports";

const formatDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const percent = (bp: number | null) => (bp === null ? "No rooms" : `${(bp / 100).toFixed(1)}%`);
const STATUS: Record<string, { label: string; tone: ChipTone }> = {
  booked: { label: "Booked", tone: "neutral" }, checked_in: { label: "Checked in", tone: "good" }, checked_out: { label: "Checked out", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "danger" }, no_show: { label: "No-show", tone: "danger" },
};

/** The manager's report: how full the hotel was and what was collected, with no revenue, income, GST or profit. */
export function LimitedReportView({ report }: { report: LimitedReport }) {
  const stays = report.bookings.filter((b) => b.nights > 0 || b.duePaise > 0);
  const nothing = report.nightsStayed === 0 && report.received.entries === 0 && report.dues.totalPaise === 0;
  return (
    <>
      {nothing ? (
        <p className="rounded-xl border border-dashed border-line p-8 text-center text-muted-foreground">Nothing was stayed or paid in this period.</p>
      ) : (
        <>
          <StatGrid>
            <StatCard label="Occupancy" value={percent(report.occupancyBp)} icon={BedDouble} note={`${report.nightsStayed} of ${report.nightsAvailable} nights stayed`} />
            <StatCard label="Nights stayed" value={report.nightsStayed} icon={Moon} note={`over ${report.days} ${report.days === 1 ? "day" : "days"}`} />
            <StatCard label="Money received" value={rupees(report.received.totalPaise)} icon={HandCoins} note={`${report.received.entries} ${report.received.entries === 1 ? "entry" : "entries"}`} />
            <StatCard label="Pending dues" value={rupees(report.dues.totalPaise)} icon={Hourglass} note={`${report.dues.bookings.length} ${report.dues.bookings.length === 1 ? "booking" : "bookings"}`} />
          </StatGrid>
          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            <section aria-label="Money received by method">
              <h3>Money received by method</h3>
              <TableScroll>
                <table aria-label="By method">
                  <tbody>
                    {(["cash", "upi", "card"] as const).map((m) => <tr key={m}><th scope="row">{METHOD_LABEL[m]}</th><td>{rupees(report.received.byMethod[m])}</td></tr>)}
                    <tr><th scope="row">Total</th><td><strong>{rupees(report.received.totalPaise)}</strong></td></tr>
                  </tbody>
                </table>
              </TableScroll>
            </section>
            <section aria-label="Nights by room type">
              <h3>Nights by room type</h3>
              <TableScroll>
                <table aria-label="By room type">
                  <tbody>
                    {report.byType.length === 0 ? <tr><td>No nights were stayed.</td></tr> : report.byType.map((t) => <tr key={t.typeId}><th scope="row">{t.typeName || "Other"}</th><td>{t.nights} {t.nights === 1 ? "night" : "nights"}</td></tr>)}
                  </tbody>
                </table>
              </TableScroll>
            </section>
          </div>
          <h3>Stays in this period</h3>
          <TableScroll tabIndex={0}>
            <table aria-label="Stays">
              <thead><tr><th>Guest</th><th className="max-md:hidden">Stay</th><th>Status</th><th className="max-md:hidden">Nights</th><th>Still owed</th></tr></thead>
              <tbody>
                {stays.map((b) => {
                  const s = STATUS[b.status] ?? { label: b.status, tone: "neutral" as const };
                  return (
                    <tr key={b.id}>
                      <td>
                        <strong>{b.guestName}</strong>
                        <small className="block text-muted-foreground md:hidden">{formatDay(b.checkIn)} to {formatDay(b.checkOut)} · {b.nights} {b.nights === 1 ? "night" : "nights"}</small>
                      </td>
                      <td className="max-md:hidden">{formatDay(b.checkIn)} to {formatDay(b.checkOut)}</td>
                      <td><Chip tone={s.tone}>{s.label}</Chip></td>
                      <td className="max-md:hidden">{b.nights}</td>
                      <td>{b.duePaise > 0 ? <Chip tone="warning">{rupees(b.duePaise)}</Chip> : "Nothing"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        </>
      )}
    </>
  );
}

/** The heading of the manager's report. */
export function LimitedReportHeader() {
  return (
    <PageHeader
      title="Reports"
      description="How full the hotel was and what was collected. Revenue, income, GST and profit are for the owner."
    />
  );
}
