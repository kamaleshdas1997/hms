import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/shell";
import { Empty } from "@/components/state";
import { AppError } from "@/server/errors";
import { listHistory } from "@/server/history";
import { requireActor } from "@/server/request";
import { changes, sentence } from "@/shared/audit-text";
import { formatDate } from "@/shared/format";
import { Button, Card, Chip, Labeled, List, Notice, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "History of changes" };

type Params = { who?: string; action?: string; from?: string; to?: string; before?: string };

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireActor();
  if (!actor.hotel || !actor.permissions.has("report.view")) return <NoAccess />;
  const p = await searchParams;
  let result: Awaited<ReturnType<typeof listHistory>> | null = null;
  let problem = "";
  try {
    result = await listHistory(actor, { userId: p.who || undefined, action: p.action || undefined, from: p.from || undefined, to: p.to || undefined, before: p.before || undefined });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    problem = error.message;
  }
  const { timeZone } = actor.hotel;
  const keep = new URLSearchParams(Object.entries({ who: p.who, action: p.action, from: p.from, to: p.to }).filter(([, v]) => v) as [string, string][]);
  return (
    <>
      <PageHeader title="History of changes" description={`Everything that was changed in ${actor.hotel.name}, with who did it and when. Only you can see this.`} />
      {problem && <Notice tone="warning" role="alert">{problem}</Notice>}
      {result && (
        <>
          <Card as="form" method="get" aria-label="Filter the history" className="grid items-end gap-x-4 sm:grid-cols-2 lg:grid-cols-4">
            <Labeled as="div"><label><span>Person</span>
              <select name="who" defaultValue={p.who ?? ""}><option value="">Everyone</option>{result.people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></Labeled>
            <Labeled as="div"><label><span>What was done</span>
              <select name="action" defaultValue={p.action ?? ""}><option value="">Anything</option>{result.actions.map((a) => <option key={a} value={a}>{sentence({ action: a, actorName: "Someone", support: false }).replace(/^Someone /, "")}</option>)}</select></label></Labeled>
            <Labeled as="div"><label><span>From</span><input type="date" name="from" defaultValue={p.from ?? ""} /></label></Labeled>
            <Labeled as="div"><label><span>To</span><input type="date" name="to" defaultValue={p.to ?? ""} /></label></Labeled>
            <div className="mb-4 flex items-center gap-3 sm:col-span-2 lg:col-span-4"><Button type="submit">Show</Button><Link href="/hotel/history">Clear</Link></div>
          </Card>
          {result.entries.length === 0 ? <Empty>No changes match.</Empty> : (
            <List aria-label="Changes">
              {result.entries.map((e) => {
                const detail = changes(e.before, e.after);
                return (
                  <li key={e.id}>
                    <div>
                      <strong>{sentence(e)}</strong>
                      {e.support && <Chip tone="warning">Made by the app owner&apos;s support staff while the hotel was open for support.</Chip>}
                      <span>{formatDate(new Date(e.at), timeZone)}</span>
                      {detail.length > 0 && <ul>{detail.slice(0, 12).map((d) => <li key={d}>{d}</li>)}</ul>}
                    </div>
                  </li>
                );
              })}
            </List>
          )}
          {result.next && <p><Link href={`/hotel/history?${new URLSearchParams({ ...Object.fromEntries(keep), before: result.next })}`}>Older changes</Link></p>}
        </>
      )}
    </>
  );
}
