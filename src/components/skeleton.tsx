import type { ReactNode } from "react";
import { Skeleton } from "@/components/shadcn/skeleton";
import { cx } from "@/components/ui";

// Grey shapes in the layout of the page that is coming, shown while it loads. Each screen has its own: a table page looks
// like a title, a button, a search row and a table; Home like four figures and two lists. The shapes are hidden from
// screen readers, which hear one short message instead. The pulse stops for people who ask their device for less motion
// (globals.css).

/** The wrapper: one message for screen readers, and the shapes hidden from them. */
function Frame({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

/** The page's own `main`. Inside the menu layout (`bare`) the layout already has one, so only the contents are drawn. */
function Page({ bare, className, children }: { bare?: boolean; className?: string; children: ReactNode }) {
  return bare ? <>{children}</> : <main className={className ?? "mx-auto w-full max-w-6xl px-5 pb-16 pt-6 md:px-8 md:pt-8"}>{children}</main>;
}

/** One grey shape. */
const Bone = ({ className }: { className?: string }) => <Skeleton className={className} />;

/** The title of a page with a line under it, a rule below, and a button at the right. Like PageHeader. */
function HeaderBones({ action = false }: { action?: boolean }) {
  return (
    <div className="mb-6 flex items-start justify-between gap-4 border-b border-line pb-5">
      <div className="min-w-0 flex-1">
        <Bone className="h-7 w-48" />
        <Bone className="mt-2.5 h-4 w-full max-w-md" />
      </div>
      {action && <Bone className="h-10 w-32 rounded-lg" />}
    </div>
  );
}

/** A row of figure cards, like StatGrid. */
function StatBones({ count = 4 }: { count?: number }) {
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-xl border border-line bg-card p-4 shadow-sm">
          <div className="flex items-start justify-between"><Bone className="h-4 w-24" /><Bone className="size-8 rounded-lg" /></div>
          <Bone className="mt-3 h-8 w-16" />
          <Bone className="mt-2 h-3 w-28" />
        </div>
      ))}
    </div>
  );
}

/** A bar with a search box and a drop-down list above a table. */
function FilterBones() {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <Bone className="h-11 min-w-56 flex-1 rounded-md" />
      <Bone className="h-11 w-44 rounded-md" />
    </div>
  );
}

/** A table in its frame: a header row and rows of cells, the last one a button. Like TableScroll. */
function TableBones({ rows = 6, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-card shadow-sm">
      <div className="flex gap-4 border-b border-line bg-wash px-4 py-3">
        {Array.from({ length: columns }, (_, c) => <Bone key={c} className={cx("h-3", c === 0 ? "w-24" : "w-16")} />)}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 border-b border-line px-4 py-3.5 last:border-b-0">
          {Array.from({ length: columns }, (_, c) => (
            <div key={c} className={c === 0 ? "w-24 flex-none sm:w-40" : "hidden flex-1 sm:block"}>
              {c === 0 ? <><Bone className="h-4 w-full" /><Bone className="mt-1.5 h-3 w-2/3" /></> : <Bone className={cx("h-4", c === columns - 1 ? "ml-auto w-16 rounded-lg" : "w-3/4")} />}
            </div>
          ))}
          <Bone className="ml-auto h-8 w-16 flex-none rounded-lg sm:hidden" />
        </div>
      ))}
    </div>
  );
}

/** A white panel with a title and some rows of text. */
function PanelBones({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cx("rounded-xl border border-line bg-card p-5 shadow-sm", className)}>
      <Bone className="mb-4 h-5 w-36" />
      <div className="flex flex-col gap-3.5">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1"><Bone className="h-4 w-2/5" /><Bone className="mt-1.5 h-3 w-1/4" /></div>
            <Bone className="h-6 w-20 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A form's boxes: a label over a box, `count` times. */
function FieldBones({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="mb-4"><Bone className="mb-2 h-4 w-28" /><Bone className="h-11 w-full rounded-md" /></div>
      ))}
    </>
  );
}

/** Any other page: a title, a line under it, and a panel. Only a page with no shape of its own falls back to this. */
export function SkeletonPage({ label = "Loading…", bare = false }: { label?: string; bare?: boolean }) {
  return (
    <Page bare={bare}>
      <Frame label={label}>
        <HeaderBones />
        <PanelBones rows={4} />
      </Frame>
    </Page>
  );
}

/** A table page: Rooms, Managers, Hotels, Bookings, History. */
export function SkeletonList({ rows = 6, columns = 5, action = true, filters = false, label = "Loading…", bare = false }: { rows?: number; columns?: number; action?: boolean; filters?: boolean; label?: string; bare?: boolean }) {
  return (
    <Page bare={bare}>
      <Frame label={label}>
        <HeaderBones action={action} />
        {filters && <FilterBones />}
        <TableBones rows={rows} columns={columns} />
      </Frame>
    </Page>
  );
}

/** A form page: Hotel details, permissions, a room. Sections of boxes, then a save button. */
export function SkeletonForm({ fields = 4, label = "Loading…", narrow = false, bare = false }: { fields?: number; label?: string; narrow?: boolean; bare?: boolean }) {
  return (
    <Page bare={bare} className={narrow ? "mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-12" : undefined}>
      <Frame label={label}>
        {narrow ? <Bone className="mb-6 h-8 w-40" /> : <HeaderBones />}
        <div className="rounded-xl border border-line bg-card p-5 shadow-sm">
          <FieldBones count={fields} />
          <Bone className={cx("h-11 rounded-lg", narrow ? "w-full" : "w-36")} />
        </div>
      </Frame>
    </Page>
  );
}

/** The log in, reset and choose-a-password pages: the mark, a title and a short card. */
export function SkeletonAuth({ fields = 2, label = "Loading…" }: { fields?: number; label?: string }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-12">
      <Frame label={label}>
        <div className="mb-8 flex items-center gap-2.5"><Bone className="size-9 rounded-lg" /><Bone className="h-4 w-36" /></div>
        <Bone className="mb-5 h-8 w-40" />
        <div className="rounded-xl border border-line bg-card p-5 shadow-sm">
          <FieldBones count={fields} />
          <Bone className="h-11 w-full rounded-lg" />
        </div>
      </Frame>
    </main>
  );
}

/** Cards side by side: the plans, the plan's use. */
export function SkeletonCards({ count = 6, label = "Loading…", bare = false }: { count?: number; label?: string; bare?: boolean }) {
  return (
    <Page bare={bare}>
      <Frame label={label}>
        <HeaderBones />
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="flex flex-col gap-3 rounded-xl border border-line bg-card p-5 shadow-sm">
              <div className="flex items-center justify-between"><Bone className="h-5 w-24" /><Bone className="h-6 w-24 rounded-full" /></div>
              <Bone className="h-3 w-1/2" /><Bone className="h-3 w-2/5" /><Bone className="h-3 w-3/5" />
              <Bone className="mt-2 h-10 w-full rounded-lg" />
            </div>
          ))}
        </div>
      </Frame>
    </Page>
  );
}

/** Home: four figures, two lists and four shortcuts. */
export function SkeletonHome({ label = "Loading…", bare = true }: { label?: string; bare?: boolean }) {
  return (
    <Page bare={bare}>
      <Frame label={label}>
        <HeaderBones action />
        <StatBones />
        <div className="mb-6 grid gap-3 lg:grid-cols-2"><PanelBones /><PanelBones /></div>
        <Bone className="mb-3 h-5 w-16" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => <Bone key={i} className="h-28 rounded-xl" />)}
        </div>
      </Frame>
    </Page>
  );
}

/** Rooms down the side and days across, like the booking calendar. */
export function SkeletonTable({ rows = 6, columns = 8, label = "Loading…" }: { rows?: number; columns?: number; label?: string }) {
  return (
    <Frame label={label}>
      <div className="mb-4 flex flex-wrap gap-2"><Bone className="h-10 w-24 rounded-lg" /><Bone className="h-10 w-20 rounded-lg" /><Bone className="h-10 w-24 rounded-lg" /></div>
      <div className="overflow-hidden rounded-xl border border-line bg-card p-2 shadow-sm">
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `5.5rem repeat(${columns}, minmax(0, 1fr))` }}>
          {Array.from({ length: (rows + 1) * (columns + 1) }, (_, i) => (
            <Bone key={i} className={cx("h-9 rounded-md", i < columns + 1 && "h-7 opacity-70", i % (columns + 1) === 0 && "opacity-70")} />
          ))}
        </div>
      </div>
    </Frame>
  );
}

/** The three lists of Today: arriving, leaving, staying. */
function TodayBones() {
  return (
    <>
      <HeaderBones action />
      <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <PanelBones key={i} rows={i === 0 ? 3 : 2} />)}</div>
    </>
  );
}

/** Room status: four figures, a search row, and a grid of cards like the Rooms page. */
function TilesBones() {
  return (
    <>
      <HeaderBones />
      <StatBones />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Bone className="h-11 min-w-52 flex-1 rounded-md" />
        <Bone className="h-11 w-40 rounded-md" />
        <Bone className="h-11 w-40 rounded-md" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-xl border border-line bg-card p-5 shadow-sm">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3"><Bone className="size-10 rounded-lg" /><div><Bone className="h-5 w-24" /><Bone className="mt-1.5 h-3 w-16" /></div></div>
              <Bone className="h-6 w-16 rounded-full" />
            </div>
            <Bone className="h-12 w-full rounded-lg" />
          </div>
        ))}
      </div>
    </>
  );
}

/** Reports: a toolbar, four headline figures and a table of figures. */
function ReportBones() {
  return (
    <>
      <HeaderBones />
      <div className="mb-4 flex flex-wrap gap-2 rounded-xl border border-line bg-card p-4 shadow-sm">
        {Array.from({ length: 5 }, (_, i) => <Bone key={i} className="h-10 w-20 rounded-lg" />)}
      </div>
      <StatBones />
      <TableBones rows={7} columns={2} />
    </>
  );
}

/** A booking: its header with the figures, then sections of boxes and a summary beside them. */
function BookingBones() {
  return (
    <>
      <div className="mb-5 rounded-xl border border-line bg-card p-5 shadow-sm">
        <Bone className="h-7 w-52" /><Bone className="mt-2.5 h-4 w-64" />
        <div className="mt-4 flex gap-8"><Bone className="h-10 w-24" /><Bone className="h-10 w-24" /></div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="rounded-xl border border-line bg-card p-5 shadow-sm"><Bone className="mb-4 h-5 w-24" /><FieldBones count={4} /></div>
        <PanelBones rows={4} className="max-lg:hidden" />
      </div>
    </>
  );
}

export type PanelKind = "table" | "today" | "tiles" | "calendar" | "report" | "booking" | "overview" | "figures";

/**
 * Inside the front desk, under its menu: the part that changes while its data is read from the device. Each view of the
 * desk has the shape of the view that is coming.
 */
export function SkeletonPanel({ label = "Loading…", kind = "table" }: { label?: string; kind?: PanelKind }) {
  if (kind === "calendar") return <SkeletonTable rows={6} columns={7} label={label} />;
  return (
    <Frame label={label}>
      {kind === "today" && <TodayBones />}
      {kind === "tiles" && <TilesBones />}
      {kind === "report" && <ReportBones />}
      {kind === "booking" && <BookingBones />}
      {kind === "figures" && <><StatBones count={2} /><TableBones rows={5} columns={4} /></>}
      {kind === "overview" && <><StatBones /><Bone className="h-10 w-40 rounded-lg" /></>}
      {kind === "table" && <><HeaderBones action /><FilterBones /><TableBones rows={6} columns={6} /></>}
    </Frame>
  );
}

/** The front desk while its data is read from the device. It opens on Today. */
export function SkeletonDesk({ label = "Opening the front desk…" }: { label?: string }) {
  return (
    <div>
      <Frame label={label}>
        <TodayBones />
      </Frame>
    </div>
  );
}
