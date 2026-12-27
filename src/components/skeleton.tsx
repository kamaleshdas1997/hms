import type { ReactNode } from "react";

// Grey shapes in the layout of the page that is coming, shown while it loads. The shapes are hidden from screen readers,
// which hear one short message instead. The movement stops for people who ask their device for less motion (globals.css).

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
  return bare ? <>{children}</> : <main className={className}>{children}</main>;
}

const Bar = ({ width = "100%", height = "1rem" }: { width?: string; height?: string }) => (
  <span className="skeleton" style={{ width, height, display: "block" }} />
);

/** The title of a page, and some lines of text under it. */
function Heading({ lines = 2 }: { lines?: number }) {
  return (
    <>
      <div className="skeleton-gap"><Bar width="40%" height="1.6rem" /></div>
      {Array.from({ length: lines }, (_, i) => <div key={i} className="skeleton-gap"><Bar width={i === lines - 1 ? "70%" : "100%"} /></div>)}
    </>
  );
}

/** A list of rows, like the lists of rooms, hotels, managers and devices. */
export function SkeletonList({ rows = 5, label = "Loading…", bare = false }: { rows?: number; label?: string; bare?: boolean }) {
  return (
    <Page bare={bare}>
      <Frame label={label}>
        <Heading />
        <ul className="list skeleton-list">
          {Array.from({ length: rows }, (_, i) => (
            <li key={i}>
              <div style={{ flex: 1 }}><Bar width="35%" /><Bar width="60%" height=".8rem" /></div>
              <Bar width="5rem" height="2rem" />
            </li>
          ))}
        </ul>
      </Frame>
    </Page>
  );
}

/** A form: labels over boxes, and a button. */
export function SkeletonForm({ fields = 4, label = "Loading…", narrow = false, bare = false }: { fields?: number; label?: string; narrow?: boolean; bare?: boolean }) {
  return (
    <Page bare={bare} className={narrow ? "narrow" : undefined}>
      <Frame label={label}>
        <Heading lines={1} />
        <div className="card">
          {Array.from({ length: fields }, (_, i) => (
            <div key={i} className="skeleton-gap"><Bar width="30%" height=".9rem" /><Bar height="2.75rem" /></div>
          ))}
          <Bar width="8rem" height="2.75rem" />
        </div>
      </Frame>
    </Page>
  );
}

/** Rooms down the side and days across, like the booking calendar. */
export function SkeletonTable({ rows = 6, columns = 8, label = "Loading…" }: { rows?: number; columns?: number; label?: string }) {
  return (
    <Frame label={label}>
      <div className="skeleton-table" style={{ gridTemplateColumns: `5.5rem repeat(${columns}, 1fr)` }}>
        {Array.from({ length: rows * (columns + 1) }, (_, i) => <Bar key={i} height="2rem" />)}
      </div>
    </Frame>
  );
}

/** The front desk while its data is read from the device. */
export function SkeletonDesk({ label = "Opening the front desk…" }: { label?: string }) {
  return (
    <main>
      <Frame label={label}>
        <Heading lines={1} />
        <div className="skeleton-row">{Array.from({ length: 5 }, (_, i) => <Bar key={i} width="6rem" height="2.75rem" />)}</div>
        <div className="skeleton-gap"><Bar width="50%" /></div>
        <div className="skeleton-gap"><Bar width="45%" /></div>
        <div className="skeleton-gap"><Bar width="55%" /></div>
      </Frame>
    </main>
  );
}

/** Inside the front desk, under its menu: the part that changes. */
export function SkeletonPanel({ label = "Loading…" }: { label?: string }) {
  return <SkeletonTable rows={5} columns={6} label={label} />;
}
