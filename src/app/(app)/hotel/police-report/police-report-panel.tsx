"use client";

import { useEffect, useState } from "react";
import { Download, FileSpreadsheet, LoaderCircle } from "lucide-react";
import { Button, Card, Labeled, Notice } from "@/components/ui";
import { monthName, ROWS_PER_PART } from "@/shared/police-report";

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-IN", { month: "long", timeZone: "UTC" }));

/** Picks a month and downloads its police register, one file at a time when there are many bookings. */
export function PoliceReportPanel({ today }: { today: string }) {
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const key = `${year}-${String(month).padStart(2, "0")}`;
  const [info, setInfo] = useState<{ bookings: number; parts: number } | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    // Looking at another month asks how many bookings it has: a count, and no pictures.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInfo(null);
    setError("");
    void fetch(`/api/reports/police?month=${key}&info=1`, { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, body: (await r.json().catch(() => ({}))) as { bookings?: number; parts?: number; error?: string } }))
      .then(({ ok, body }) => {
        if (!live) return;
        if (!ok) setError(body.error ?? "The month could not be looked at.");
        else setInfo({ bookings: body.bookings ?? 0, parts: body.parts ?? 1 });
      })
      .catch(() => { if (live) setError("The month needs the internet to be looked at."); });
    return () => { live = false; };
  }, [key]);

  async function download(part: number) {
    setWorking(part);
    setError("");
    try {
      const reply = await fetch(`/api/reports/police?month=${key}&part=${part}`, { cache: "no-store" });
      if (!reply.ok) {
        const body = (await reply.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "The file could not be made.");
      }
      const name = /filename="([^"]+)"/.exec(reply.headers.get("Content-Disposition") ?? "")?.[1] ?? `police-register-${key}.xlsx`;
      const url = URL.createObjectURL(await reply.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(failure instanceof TypeError ? "The file needs the internet to be made." : (failure as Error).message);
    } finally {
      setWorking(null);
    }
  }

  const thisYear = Number(today.slice(0, 4));
  return (
    <Card as="section" aria-label="Police report">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Labeled as="div" className="mb-0 w-44">
          <label>
            <span>Month</span>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
            </select>
          </label>
        </Labeled>
        <Labeled as="div" className="mb-0 w-32">
          <label>
            <span>Year</span>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {Array.from({ length: 6 }, (_, i) => thisYear - i).map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        </Labeled>
      </div>
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      {!info && !error && <p role="status" className="text-sm text-muted-foreground">Counting the bookings of {monthName(key)}…</p>}
      {info && (
        <>
          <p className="mt-0 flex items-center gap-2 font-medium">
            <FileSpreadsheet className="size-5" aria-hidden="true" />
            {info.bookings === 0 ? `No guest stayed in ${monthName(key)}.` : `${info.bookings} ${info.bookings === 1 ? "booking" : "bookings"} in ${monthName(key)}`}
          </p>
          {info.bookings > 0 && (
            <>
              {info.parts > 1 && (
                <p className="text-sm text-muted-foreground">
                  So that each file stays a size Excel and email can take, the month is made in {info.parts} files of up to {ROWS_PER_PART} bookings.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {Array.from({ length: info.parts }, (_, i) => i + 1).map((part) => (
                  <Button key={part} type="button" variant={part === 1 ? "primary" : "secondary"} disabled={working !== null} onClick={() => void download(part)}>
                    {working === part ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
                    {working === part ? "Preparing…" : info.parts > 1 ? `Download part ${part} of ${info.parts}` : "Download the Excel file"}
                  </Button>
                ))}
              </div>
              <p role="status" className="mb-0 mt-3 text-sm text-muted-foreground">
                {working !== null
                  ? "Making the file. This can take up to a minute, because the pictures are made smaller one by one."
                  : "Needs the internet. The file holds IDs and signatures: keep it safe and delete it when it is no longer needed."}
              </p>
            </>
          )}
        </>
      )}
    </Card>
  );
}
