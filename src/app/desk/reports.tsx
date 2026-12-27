"use client";

import { SkeletonPanel } from "@/components/skeleton";
import { useCallback, useEffect, useMemo, useState } from "react";
import { localDb } from "@/local/vault";
import { addDays } from "@/shared/bookings";
import { rupees } from "@/shared/money";
import { dayOf } from "@/shared/offline";
import { METHOD_LABEL } from "@/shared/payments";
import { rangeFor, rangeProblem, type RangeKind } from "@/shared/reports";
import type { ReportReply } from "@/server/reports";
import type { GstSummary } from "@/shared/gst-summary";
import { useDeskData } from "./bookings";
import { ExpensesView } from "./expenses";

const KINDS: { kind: RangeKind; label: string }[] = [
  { kind: "day", label: "Day" }, { kind: "week", label: "Week" }, { kind: "month", label: "Month" }, { kind: "year", label: "Financial year" }, { kind: "custom", label: "Custom" },
];
const formatDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const percent = (bp: number | null) => (bp === null ? "No rooms" : `${(bp / 100).toFixed(1)}%`);
const LAST = "lastReport";
type Saved = { query: string; report: ReportReply };
type Detail = "revenue" | "nights" | "received" | "dues" | null;

/** Moves the anchor day by one period, so that "next" and "back" keep the kind of period. */
function shift(kind: Exclude<RangeKind, "custom">, anchor: string, by: 1 | -1): string {
  const r = rangeFor(kind, anchor);
  return by === 1 ? addDays(r.to, 1) : addDays(r.from, -1);
}

/**
 * The owner's figures: worked out by the server, and the last one opened is kept on the device, so that it can still be
 * seen offline with the time it was made.
 */
export function DeskReports({ go }: { go: (hash: string) => void }) {
  const data = useDeskData();
  const today = data?.hotel ? dayOf(new Date(), data.hotel.timeZone) : "";
  const [kind, setKind] = useState<RangeKind>("month");
  const [anchor, setAnchor] = useState("");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [report, setReport] = useState<ReportReply | null>(null);
  const [offlineCopy, setOfflineCopy] = useState<Saved | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<Detail>(null);
  const [split, setSplit] = useState<"room" | "type" | "none">("none");
  const [csvOn, setCsvOn] = useState(true);
  const [tab, setTab] = useState<"figures" | "gst" | "expenses">("figures");

  const day = anchor || today;
  const range = useMemo(() => (kind === "custom" ? custom : day ? rangeFor(kind, day) : { from: "", to: "" }), [kind, day, custom]);
  const query = `from=${range.from}&to=${range.to}`;
  const canSee = data?.permissions.includes("report.view") ?? false;

  useEffect(() => {
    // Whether the plan includes export, so that the link is only shown when it will work.
    void fetch("/api/usage").then((r) => (r.ok ? r.json() : null)).then((u: { csvExport?: boolean } | null) => { if (u && u.csvExport === false) setCsvOn(false); }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    if (!range.from || rangeProblem(range)) return;
    setLoading(true);
    setError("");
    try {
      const reply = await fetch(`/api/reports?${query}`, { cache: "no-store" });
      const body = (await reply.json().catch(() => ({}))) as ReportReply & { error?: string };
      if (!reply.ok) throw new Error(body.error ?? "The report could not be made.");
      setReport(body);
      setOfflineCopy(null);
      await localDb().meta.put({ key: LAST, value: { query, report: body } satisfies Saved });
    } catch (failure) {
      setReport(null);
      const saved = (await localDb().meta.get(LAST))?.value as Saved | undefined;
      setOfflineCopy(saved ?? null);
      setError(failure instanceof TypeError ? "You are offline, so a new report cannot be made." : (failure as Error).message);
    } finally {
      setLoading(false);
    }
  }, [query, range]);

  useEffect(() => {
    if (!data?.hotel || !canSee || tab !== "figures") return;
    // A fresh look at every change of period.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [data?.hotel, canSee, load, tab]);

  if (!data || !data.hotel) return <SkeletonPanel />;
  if (!canSee) return <p className="notice" role="alert">Only the owner can see reports.</p>;
  const shown = report ?? offlineCopy?.report ?? null;
  const tz = data.hotel.timeZone;
  const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: tz, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  const nightsList = shown?.bookings.filter((b) => b.nights > 0) ?? [];
  const problem = kind === "custom" && custom.from ? rangeProblem(custom) : null;

  return (
    <section aria-label="Reports">
      <h2>Reports</h2>
      <p>Revenue is before GST. GST is shown on its own and is never counted as income.</p>
      <div role="group" aria-label="Period" className="tabs">
        {KINDS.map((k) => (
          <button key={k.kind} type="button" className="secondary" aria-pressed={kind === k.kind} onClick={() => { setKind(k.kind); setDetail(null); if (k.kind === "custom" && !custom.from) setCustom({ from: addDays(today, -29), to: today }); }}>
            {k.label}
          </button>
        ))}
      </div>
      {kind !== "custom" ? (
        <p className="actions">
          <button type="button" className="secondary" onClick={() => setAnchor(shift(kind, day, -1))}>Earlier</button>{" "}
          <strong>{range.from === range.to ? formatDay(range.from) : `${formatDay(range.from)} to ${formatDay(range.to)}`}</strong>{" "}
          <button type="button" className="secondary" onClick={() => setAnchor(shift(kind, day, 1))}>Later</button>
        </p>
      ) : (
        <div>
          <div className="field"><label><span>First day</span><input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></label></div>
          <div className="field"><label><span>Last day</span><input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></label></div>
          {problem && <p className="notice error" role="alert">{problem}</p>}
        </div>
      )}
      <div role="group" aria-label="Report" className="tabs">
        <button type="button" className="secondary" aria-pressed={tab === "figures"} onClick={() => setTab("figures")}>Income and occupancy</button>{" "}
        <button type="button" className="secondary" aria-pressed={tab === "gst"} onClick={() => setTab("gst")}>GST summary</button>{" "}
        <button type="button" className="secondary" aria-pressed={tab === "expenses"} onClick={() => setTab("expenses")}>Expenses</button>
      </div>
      {range.from && !rangeProblem(range) && (csvOn ? (
        <p>
          <a className="button secondary" href={`/api/reports/export?type=${tab === "figures" ? "report" : tab}&from=${range.from}&to=${range.to}`} download>
            Download {tab === "figures" ? "income report" : tab === "gst" ? "GST summary" : "expenses"} as CSV
          </a>{" "}
          <span>Opens in Excel. Needs internet.</span>
        </p>
      ) : <p>Export to CSV is not part of your plan.</p>)}
      {tab === "expenses" ? <ExpensesView range={range} today={today} /> : tab === "gst" ? <GstView range={range} timeZone={tz} /> : (
        <>
      {loading && <SkeletonPanel label="Working out the report…" />}
      {error && <p className="notice warning" role="alert">{error}</p>}
      {offlineCopy && (
        <p className="notice" role="status">
          Showing the last report you opened, for {formatDay(offlineCopy.report.range.from)} to {formatDay(offlineCopy.report.range.to)}, as it was on {when(offlineCopy.report.madeAt)}.
        </p>
      )}
      {shown && (
        <>
          <p>Made {when(shown.madeAt)} from what the devices had sent by then.</p>
          {shown.staleDevices.length > 0 && (
            <div className="notice warning" role="alert">
              <p>These devices have not synced for more than a day, so what they hold is not in these figures:</p>
              <ul>{shown.staleDevices.map((d, i) => <li key={i}>{d.name} ({d.userName}), last seen {when(d.lastSeenAt)}</li>)}</ul>
            </div>
          )}
          {shown.bookings.length === 0 && shown.received.entries === 0 && shown.bookedNotStayedPaise === 0 ? (
            <p>Nothing was stayed, booked or paid in this period.</p>
          ) : (
            <>
              <section className="kpi-grid" aria-label="Key figures">
                <article className="card kpi"><span>Revenue (before GST)</span><strong>{rupees(shown.revenuePaise)}</strong><small>Nights stayed in this period</small></article>
                <article className="card kpi"><span>Net income</span><strong>{rupees(shown.netIncomePaise)}</strong><small>After {rupees(shown.deductionsPaise)} deductions</small></article>
                <article className="card kpi"><span>Profit</span><strong>{rupees(shown.profitPaise ?? shown.netIncomePaise)}</strong><small>After {rupees(shown.expenses?.totalPaise ?? 0)} expenses</small></article>
                <article className="card kpi"><span>Occupancy</span><strong>{percent(shown.occupancyBp)}</strong><small>{shown.nightsStayed} of {shown.nightsAvailable} nights stayed</small></article>
              </section>
              <section className="kpi-strip" aria-label="Other figures">
                <div><span>GST collected (not income)</span><strong>{rupees(shown.gstPaise)}</strong></div>
                <div><span>Booked, not yet stayed</span><strong>{rupees(shown.bookedNotStayedPaise)}</strong></div>
                <div><span>Money received</span><strong>{rupees(shown.received.totalPaise)}</strong><small>Cash {rupees(shown.received.byMethod.cash)} · UPI {rupees(shown.received.byMethod.upi)} · Card {rupees(shown.received.byMethod.card)}</small></div>
                <div><span>Pending dues</span><strong>{rupees(shown.dues.totalPaise)}</strong></div>
              </section>
              <h3>All figures</h3>
              <table aria-label="Figures">
                <tbody>
                  <Row label="Revenue (before GST)" value={rupees(shown.revenuePaise)} open={detail === "revenue"} onOpen={() => setDetail(detail === "revenue" ? null : "revenue")} />
                  <tr><th scope="row">Deductions</th><td>{rupees(shown.deductionsPaise)}</td></tr>
                  <tr><th scope="row">Net income</th><td><strong>{rupees(shown.netIncomePaise)}</strong></td></tr>
                  <tr><th scope="row">Expenses</th><td>{rupees(shown.expenses?.totalPaise ?? 0)}</td></tr>
                  <tr><th scope="row">Profit (net income less expenses)</th><td><strong>{rupees(shown.profitPaise ?? shown.netIncomePaise)}</strong></td></tr>
                  <tr><th scope="row">GST collected (not income)</th><td>{rupees(shown.gstPaise)}</td></tr>
                  <Row label="Nights stayed" value={`${shown.nightsStayed} of ${shown.nightsAvailable}`} open={detail === "nights"} onOpen={() => setDetail(detail === "nights" ? null : "nights")} />
                  <tr><th scope="row">Occupancy</th><td>{percent(shown.occupancyBp)}</td></tr>
                  <tr><th scope="row">Booked, not yet stayed</th><td>{rupees(shown.bookedNotStayedPaise)}</td></tr>
                  <Row label="Money received" value={rupees(shown.received.totalPaise)} open={detail === "received"} onOpen={() => setDetail(detail === "received" ? null : "received")} />
                  {(["cash", "upi", "card"] as const).map((m) => <tr key={m}><th scope="row">&nbsp;&nbsp;{METHOD_LABEL[m]}</th><td>{rupees(shown.received.byMethod[m])}</td></tr>)}
                  <Row label="Pending dues" value={rupees(shown.dues.totalPaise)} open={detail === "dues"} onOpen={() => setDetail(detail === "dues" ? null : "dues")} />
                </tbody>
              </table>

              {detail && (
                <section aria-label="Behind this figure">
                  <h3>{{ revenue: "Bookings behind revenue", nights: "Bookings behind the nights", received: "Money entries", dues: "Bookings with dues" }[detail]}</h3>
                  <ul className="list">
                    {detail === "revenue" && shown.bookings.filter((b) => b.revenuePaise > 0).map((b) => (
                      <li key={b.id}><span>{b.guestName}: {b.checkIn} to {b.checkOut} ({b.nights} {b.nights === 1 ? "night" : "nights"}), {rupees(b.revenuePaise)}</span><button type="button" className="secondary" onClick={() => go(`booking/edit/${b.id}`)}>Open {b.guestName}</button></li>
                    ))}
                    {detail === "nights" && nightsList.map((b) => (
                      <li key={b.id}><span>{b.guestName}: {b.nights} {b.nights === 1 ? "night" : "nights"} in this period</span><button type="button" className="secondary" onClick={() => go(`booking/edit/${b.id}`)}>Open {b.guestName}</button></li>
                    ))}
                    {detail === "received" && shown.received.lines.map((l) => (
                      <li key={l.id}><span>{formatDay(l.paidOn)}: {l.guestName || "a booking"}, {l.kind} by {METHOD_LABEL[l.method]}, {rupees(l.effectPaise)}</span><button type="button" className="secondary" onClick={() => go(`booking/edit/${l.bookingId}`)}>Open {l.guestName || "booking"}</button></li>
                    ))}
                    {detail === "dues" && shown.dues.bookings.map((d) => (
                      <li key={d.bookingId}><span>{d.guestName}: {rupees(d.duePaise)} due</span><button type="button" className="secondary" onClick={() => go(`booking/edit/${d.bookingId}`)}>Open {d.guestName}</button></li>
                    ))}
                  </ul>
                </section>
              )}

              <div role="group" aria-label="Break down by" className="tabs">
                <button type="button" className="secondary" aria-pressed={split === "none"} onClick={() => setSplit("none")}>No breakdown</button>{" "}
                <button type="button" className="secondary" aria-pressed={split === "room"} onClick={() => setSplit("room")}>By room</button>{" "}
                <button type="button" className="secondary" aria-pressed={split === "type"} onClick={() => setSplit("type")}>By room type</button>
              </div>
              {split !== "none" && (
                <div className="table-scroll" tabIndex={0}>
                <table aria-label={split === "room" ? "By room" : "By room type"}>
                  <thead><tr><th>{split === "room" ? "Room" : "Room type"}</th><th>Nights</th><th>Revenue</th><th>Net income</th></tr></thead>
                  <tbody>
                    {(split === "room" ? shown.byRoom.map((r) => ({ key: r.roomId, name: `${r.number}${r.typeName ? ` (${r.typeName})` : ""}`, ...r })) : shown.byType.map((t) => ({ key: t.typeId, name: t.typeName, ...t }))).map((r) => (
                      <tr key={r.key}><td>{r.name}</td><td>{r.nights}</td><td>{rupees(r.revenuePaise)}</td><td>{rupees(r.netIncomePaise)}</td></tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
              {split !== "none" && <p>Extra charges such as a late checkout are in the revenue above but in no room.</p>}
            </>
          )}
        </>
      )}
        </>
      )}
    </section>
  );
}

function Row({ label, value, open, onOpen }: { label: string; value: string; open: boolean; onOpen: () => void }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td><button type="button" className="secondary" aria-expanded={open} onClick={onOpen}>{value}</button></td>
    </tr>
  );
}

const LAST_GST = "lastGstSummary";

/** The GST figures of the period, from the bills and credit notes as issued. The last one opened is kept for offline. */
function GstView({ range, timeZone }: { range: { from: string; to: string }; timeZone: string }) {
  const [summary, setSummary] = useState<(GstSummary & { madeAt: string }) | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const query = `from=${range.from}&to=${range.to}&report=gst`;
  useEffect(() => {
    if (!range.from || rangeProblem(range)) return;
    let live = true;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const reply = await fetch(`/api/reports?${query}`, { cache: "no-store" });
        const body = (await reply.json().catch(() => ({}))) as GstSummary & { madeAt: string; error?: string };
        if (!reply.ok) throw new Error(body.error ?? "The summary could not be made.");
        if (!live) return;
        setSummary(body);
        setOffline(false);
        await localDb().meta.put({ key: LAST_GST, value: body });
      } catch (failure) {
        if (!live) return;
        const saved = (await localDb().meta.get(LAST_GST))?.value as (GstSummary & { madeAt: string }) | undefined;
        setSummary(saved ?? null);
        setOffline(!!saved);
        setError(failure instanceof TypeError ? "You are offline, so a new summary cannot be made." : (failure as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [query, range]);

  const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <section aria-label="GST summary">
      <h3>GST summary</h3>
      {loading && <SkeletonPanel label="Working out the summary…" />}
      {error && <p className="notice warning" role="alert">{error}</p>}
      {summary && (
        <>
          <p className="notice" role="note">{summary.notice}</p>
          {offline && <p className="notice" role="status">Showing the last summary you opened, for {formatDay(summary.range.from)} to {formatDay(summary.range.to)}, as it was on {when(summary.madeAt)}.</p>}
          <p>Made {when(summary.madeAt)}. {summary.billCount} {summary.billCount === 1 ? "bill" : "bills"} issued in this period.{" "}
            {summary.matchesBills ? "The table adds up to the bills." : <strong>The table does not add up to the bills: ask for help before using it.</strong>}</p>
          {summary.billCount === 0 && summary.creditNotes.length === 0 ? <p>No bills or credit notes were issued in this period.</p> : (
            <>
              <RateTable title="Billed" rows={summary.billed} total={summary.billedTotal} />
              {summary.credited.length > 0 && <RateTable title="Credit notes taken off" rows={summary.credited} total={summary.creditedTotal} />}
              <RateTable title="Net: billed less credit notes" rows={summary.net} total={summary.netTotal} strong />
              {summary.creditNotes.length > 0 && (
                <section aria-label="Credit notes">
                  <h4>Credit notes in this period</h4>
                  <ul className="list">{summary.creditNotes.map((n) => <li key={n.number}>{n.number} for bill {n.billNumber}, {formatDay(n.issuedOn)}: {rupees(n.totalPaise)} (GST {rupees(n.gstPaise)}). {n.reason}</li>)}</ul>
                </section>
              )}
              <section aria-label="Bills without GST">
                <h4>Bills with GST taken off</h4>
                {summary.gstRemoved.length === 0 ? <p>None.</p> : (
                  <ul className="list">{summary.gstRemoved.map((b) => <li key={b.number}>{b.number}, {formatDay(b.issuedOn)}, {b.guestName}, {rupees(b.totalPaise)}. Taken off by {b.byName}: {b.reason}</li>)}</ul>
                )}
                <p>Taking GST off a bill does not remove the duty to pay it.</p>
              </section>
              <section aria-label="Bills by device series">
                <h4>Bills by device series</h4>
                {summary.series.map((g) => (
                  <div key={`${g.series}-${g.fy}`}>
                    <h5>Series {g.series}, year {g.fy}{g.deviceNames.length ? ` (${g.deviceNames.join(", ")})` : ""}</h5>
                    <ul className="list">
                      {g.bills.map((b) => (
                        <li key={b.number}>{b.number}, {formatDay(b.issuedOn)}, {rupees(b.totalPaise)}{b.cancelled ? ", cancelled by credit note" : ""}{b.late ? ", made out of order: check the device clock" : ""}</li>
                      ))}
                    </ul>
                    {g.missing.length > 0 && <p className="notice warning" role="alert">Not found on the server: {g.missing.join(", ")}. A device may not have synced yet.</p>}
                  </div>
                ))}
              </section>
            </>
          )}
        </>
      )}
    </section>
  );
}

function RateTable({ title, rows, total, strong }: { title: string; rows: GstSummary["billed"]; total: GstSummary["billedTotal"]; strong?: boolean }) {
  return (
    <div className="table-scroll" tabIndex={0}>
    <table aria-label={title}>
      <caption>{title}</caption>
      <thead><tr><th>GST rate</th><th>Taxable value</th><th>CGST</th><th>SGST</th><th>GST</th></tr></thead>
      <tbody>
        {rows.map((r) => <tr key={r.rateBp}><td>{r.rateBp === 0 ? "No GST" : `${r.rateBp / 100}%`}</td><td>{rupees(r.taxablePaise)}</td><td>{rupees(r.cgstPaise)}</td><td>{rupees(r.sgstPaise)}</td><td>{rupees(r.cgstPaise + r.sgstPaise)}</td></tr>)}
        <tr><th scope="row">Total</th><td>{strong ? <strong>{rupees(total.taxablePaise)}</strong> : rupees(total.taxablePaise)}</td><td>{rupees(total.cgstPaise)}</td><td>{rupees(total.sgstPaise)}</td><td>{rupees(total.gstPaise)}</td></tr>
      </tbody>
    </table>
    </div>
  );
}
