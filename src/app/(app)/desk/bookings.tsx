"use client";

import { BedDouble, CalendarDays, ChevronRight, Phone, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SkeletonPanel } from "@/components/skeleton";
import { Input } from "@/components/shadcn/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { planAccess, READ_ONLY_MESSAGE } from "@/shared/access";
import { useMemo, useState } from "react";
import { useLive } from "@/local/use-live";
import { localDb } from "@/local/vault";
import { Store } from "@/local/store";
import {
  addDays, bookingTotals, totalsOf, buildNights, buildNightsFor, checkShape, freeRooms, nightsBetween,
  reshapeNights, searchBookings, singleRoomId, type BookingRecord,
} from "@/shared/bookings";
import { newId } from "@/local/ids";
import { queueIdPhoto, queueSignature } from "@/local/id-photo";
import { SignaturePad } from "./signature-pad";
import { Pager } from "@/components/pager";
import { BookingView } from "./booking-view";
import { DEFAULT_PAGE_SIZE, paginate } from "@/shared/paging";
import type { IdTypeOrNone } from "@/shared/guest-id";
import { GuestIdSection, PhotosOffNotice } from "./guest-id";
import { FieldError, goToField, invalid } from "./field-error";
import { firstInvalid, validateBooking, type BookingInput } from "@/shared/booking-validation";
import { photosOff } from "@/shared/id-photos";
import { repairBlocks, type RoomStatusRecord } from "@/shared/room-status";
import { FOREIGN_FIELDS, FOREIGN_KEYS, FORM_C_NOTICE, isForeign, type ForeignKey } from "@/shared/foreign-guest";
import { availabilityByType, roomWarning, suggestAlternatives } from "@/shared/availability";
import { PaymentsPanel } from "./payments";
import { BillPanel } from "./bill-panel";
import type { BillRecord } from "@/shared/bills";
import type { CreditNoteRecord } from "@/shared/credit-notes";
import { CancelPanel, StayChanges } from "./stay-changes";
import { balance, STATUS_LABEL, type PaymentRecord } from "@/shared/payments";
import { findGuests, type GuestRecord } from "@/shared/bookings";
import { METHODS, METHOD_LABEL, type Method } from "@/shared/payments";
import { parseRupees, rupees } from "@/shared/money";
import { dayOf, type Snapshot } from "@/shared/offline";
import type { HotelProfile } from "@/shared/hotel-profile";
import type { RoomRecord, RoomTypeRecord } from "@/shared/rooms";
import { Actions, Button, Card, Chip, Labeled, List, Notice, PageHeader, Segmented, Switch, Tabs, type ChipTone } from "@/components/ui";

export const formatDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
/** The last 4 characters of a guest's saved ID number: from the server, or from a number typed on this device and not yet sent. */
export const savedLast4Of = (g: { idLast4?: string; idNumber?: string } | undefined): string => g?.idLast4 || (g?.idNumber ? g.idNumber.replace(/[\s-]/g, "").slice(-4) : "");

const STATUS: Record<string, string> = { booked: "Booked", checked_in: "Checked in", checked_out: "Checked out", cancelled: "Cancelled", no_show: "No-show" };

/** What the booking screens read, all from the device's own copy. */
export function useDeskData() {
  return useLive(async () => {
    const db = localDb();
    const [rooms, bookings, settings, permissions, hotel, outbox, guests, payments, roomStatus, bills, creditNotes, roomTypes] = await Promise.all([
      db.rooms.toArray() as unknown as Promise<(RoomRecord & { hotelId: string })[]>,
      db.bookings.toArray() as unknown as Promise<BookingRecord[]>,
      db.meta.get("settings").then((m) => (m?.value ?? []) as Snapshot["settings"]),
      db.meta.get("permissions").then((m) => (m?.value ?? []) as string[]),
      db.meta.get("hotel").then((m) => m?.value as Snapshot["hotel"] | undefined),
      db.outbox.toArray(),
      db.guests.toArray() as unknown as Promise<GuestRecord[]>,
      db.payments.toArray() as unknown as Promise<PaymentRecord[]>,
      db.roomStatus.toArray() as unknown as Promise<RoomStatusRecord[]>,
      db.bills.toArray() as unknown as Promise<BillRecord[]>,
      db.creditNotes.toArray() as unknown as Promise<CreditNoteRecord[]>,
      db.roomTypes.toArray() as unknown as Promise<RoomTypeRecord[]>,
    ]);
    const profile = settings.find((s) => s.key === "profile")?.value as HotelProfile | undefined;
    // Whether the plan has ended, worked out on the device so that read-only mode also starts offline.
    const plan = settings.find((s) => s.key === "plan")?.value as { endsOn: string | null; graceDays: number } | undefined;
    const access = plan && hotel ? planAccess(plan, dayOf(new Date(), hotel.timeZone)) : null;
    // What waits to be sent: the records, and how many ID photos wait for each guest (they count as given).
    const waiting = new Set(outbox.map((o) => o.recordId));
    const pendingPhotos = new Map<string, number>();
    for (const o of outbox) {
      const guestId = o.table === "idPhotos" ? (o.record as { guestId?: string } | undefined)?.guestId : undefined;
      if (guestId) pendingPhotos.set(guestId, (pendingPhotos.get(guestId) ?? 0) + 1);
    }
    // A hotel on Google Drive whose owner has not connected it yet cannot save ID photos or signatures.
    const noPhotos = photosOff(settings.find((s) => s.key === "photoStorage")?.value as { provider: string; connected: boolean } | undefined);
    // Signatures waiting on this device to be sent count as taken.
    const pendingSignatures = new Set(outbox.flatMap((o) => (o.table === "signatures" ? [(o.record as { bookingId?: string } | undefined)?.bookingId ?? ""] : [])));
    return { rooms, roomTypes, bookings, profile, permissions, hotel, waiting, pendingPhotos, pendingSignatures, guests, payments, roomStatus, bills, creditNotes, access, noPhotos };
  });
}

export function DeskBookings({ view, go }: { view: string; go: (hash: string) => void }) {
  const data = useDeskData();
  if (!data || !data.hotel) return <SkeletonPanel kind="table" label="Opening bookings…" />;
  const canEdit = data.permissions.includes("booking.edit");
  const today = dayOf(new Date(), data.hotel.timeZone);
  if (view === "new" || view.startsWith("new/") || view.startsWith("edit/")) {
    const existing = view.startsWith("edit/") ? data.bookings.find((b) => b.id === view.slice(5)) : undefined;
    if (!canEdit) return <Notice role="alert">You do not have permission to create or change bookings.</Notice>;
    // A guest who has checked out is looked at, not changed: the same screen, read only (even when the plan is read only).
    if (existing?.status === "checked_out") return <BookingView key={existing.id} booking={existing} data={data} today={today} back={() => go("bookings")} />;
    // Read-only: a guest already checked in can still be checked out and billed, nothing else can be added or changed.
    if (data.access?.state === "readonly" && existing?.status !== "checked_in") return <Notice role="alert">{READ_ONLY_MESSAGE}</Notice>;
    if (view.startsWith("edit/") && !existing) return <p>That booking is not on this device.</p>;
    // From the calendar: new/<room id>/<date> fills in the room and the first night.
    const [, pickedRoom, pickedDay] = view.startsWith("new/") ? view.split("/") : [];
    return <BookingForm key={existing?.id ?? view} data={data} today={today} existing={existing} start={{ roomId: pickedRoom, day: pickedDay }} done={() => go(pickedRoom ? "calendar" : "bookings")} />;
  }
  return <BookingList data={data} canEdit={canEdit} go={go} />;
}

export type Data = NonNullable<ReturnType<typeof useDeskData>>;

const STATUS_TONE: Record<string, ChipTone> = { booked: "neutral", checked_in: "good", checked_out: "neutral", cancelled: "danger", no_show: "danger" };

const HEAD = "px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground";
/** A status with a dot of its colour in front: a word as well as a colour. */
const PILL = "inline-flex items-center gap-1.5";
const Dot = () => <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />;

/** The status buttons above the list: "All" first, then each status the app knows. */
const STATUS_FILTERS: [string, string][] = [["all", "All"], ...Object.entries(STATUS)];

/** A booking's guest, room and dates, status and money, with what is left to search by above and the pages under it. */
function BookingList({ data, canEdit, go }: { data: Data; canEdit: boolean; go: (hash: string) => void }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const numbers = useMemo(() => new Map(data.rooms.map((r) => [r.id, r.number])), [data.rooms]);
  // A booking whose main guest has no ID type, number or photo yet. Older bookings are marked, never blocked.
  const idMissing = (b: BookingRecord) => {
    if (b.status !== "booked" && b.status !== "checked_in") return false;
    if (data.waiting.has(b.id)) return false; // still on its way: its photos are too
    const link = b.guests?.find((l) => l.main) ?? b.guests?.[0];
    const g = link ? data.guests.find((x) => x.id === link.guestId) : undefined;
    // Photos that cannot be saved yet (the hotel's Google Drive is not connected) are not missing.
    return !g || !g.idType || !savedLast4Of(g) || (!data.noPhotos && (g.idPhotos ?? 0) + (data.pendingPhotos.get(g.id) ?? 0) < 1);
  };
  // The search and the dates narrow the list first; the status buttons then show how many of each are left.
  const searched = searchBookings([...data.bookings].sort((a, b) => b.checkIn.localeCompare(a.checkIn)), numbers, query)
    .filter((b) => (!from || b.checkIn >= from) && (!to || b.checkIn <= to));
  const counts = new Map<string, number>();
  for (const b of searched) counts.set(b.status, (counts.get(b.status) ?? 0) + 1);
  const found = searched.filter((b) => status === "all" || b.status === status);
  const paged = paginate(found, page, size);
  const narrowed = query !== "" || status !== "all" || from !== "" || to !== "";
  const backwards = from !== "" && to !== "" && to < from;
  const clear = () => { setQuery(""); setStatus("all"); setFrom(""); setTo(""); setPage(1); };
  return (
    <section aria-label="Bookings">
      <PageHeader
        title="Bookings"
        actions={canEdit && <Button type="button" onClick={() => go("booking/new")}>New booking</Button>}
      />
      <div className="mb-5 grid gap-4" role="search" aria-label="Find bookings">
        <div className="flex flex-wrap items-end gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search" className="h-11 rounded-full bg-card pl-10 shadow-sm" value={query} placeholder="Guest name, phone or room number"
              aria-label="Find by guest name, phone or room number" onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            />
          </div>
          <label className="grid gap-1 text-xs font-semibold text-muted-foreground">
            Check-in from
            <Input type="date" className="h-11 w-40 rounded-xl bg-card text-foreground shadow-sm" value={from} max={to || undefined} aria-invalid={backwards || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-muted-foreground">
            Check-in to
            <Input type="date" className="h-11 w-40 rounded-xl bg-card text-foreground shadow-sm" value={to} min={from || undefined} aria-invalid={backwards || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
          </label>
          {narrowed && <Button variant="ghost" type="button" onClick={clear}><X className="size-4" aria-hidden="true" />Clear filters</Button>}
        </div>
        {backwards && <p role="alert" className="m-0 text-sm font-medium text-danger-700">The end date is before the start date, so no booking can match.</p>}
        <ToggleGroup
          type="single" variant="outline" size="sm" spacing={2} aria-label="Status" value={status} className="flex-wrap justify-start"
          onValueChange={(next) => { setStatus(next || "all"); setPage(1); }}
        >
          {STATUS_FILTERS.map(([value, label]) => (
            <ToggleGroupItem
              key={value} value={value}
              className="group min-h-9 gap-2 rounded-full border-border bg-card px-3.5 shadow-sm transition-colors data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
            >
              {label}
              <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground group-data-[state=on]:bg-primary-foreground/20 group-data-[state=on]:text-primary-foreground">
                {value === "all" ? searched.length : counts.get(value) ?? 0}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {found.length === 0 ? (
        <Card as="div" className="grid place-items-center gap-2 p-10 text-center">
          <BedDouble className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="m-0 font-semibold">{data.bookings.length ? "No booking matches." : "No bookings on this device yet."}</p>
          {narrowed && data.bookings.length > 0 && <Button variant="secondary" type="button" onClick={clear}>Clear filters</Button>}
        </Card>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
          <Table aria-label="Bookings list">
            <TableHeader className="bg-wash/70">
              <TableRow className="hover:bg-transparent">
                <TableHead className={HEAD}>Guest</TableHead>
                <TableHead className={cn(HEAD, "max-md:hidden")}>Room and stay</TableHead>
                <TableHead className={HEAD}>Status</TableHead>
                <TableHead className={cn(HEAD, "text-right max-md:hidden")}>Amount</TableHead>
                <TableHead className={HEAD}><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paged.rows.map((b) => {
                const roomNumbers = [...new Set(b.nights.map((n) => numbers.get(n.roomId) ?? "?"))].join(", ");
                const total = totalsOf(b).totalPaise;
                const paid = balance(total, data.payments.filter((p) => p.bookingId === b.id)).status;
                const paidTone: ChipTone = paid === "paid" || paid === "overpaid" ? "good" : paid === "partly_paid" ? "warning" : "neutral";
                return (
                  <TableRow key={b.id} className="transition-colors hover:bg-primary/5">
                    <TableCell className="px-4 py-3.5 align-top whitespace-normal">
                      <strong className="block font-semibold leading-tight">{b.guestName}</strong>
                      <small className="mt-0.5 flex items-center gap-1 text-muted-foreground"><Phone className="size-3" aria-hidden="true" />{b.guestPhone}</small>
                      {(data.waiting.has(b.id) || idMissing(b)) && (
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {data.waiting.has(b.id) && <Chip tone="neutral">Not confirmed yet</Chip>}
                          {idMissing(b) && <Chip tone="warning">ID missing</Chip>}
                        </span>
                      )}
                      <small className="mt-1.5 block text-muted-foreground md:hidden">Room {roomNumbers} · {formatDay(b.checkIn)} to {formatDay(b.checkOut)} · {rupees(total)}</small>
                    </TableCell>
                    <TableCell className="px-4 py-3.5 align-top whitespace-normal max-md:hidden">
                      <span className="inline-flex items-center gap-1.5 font-semibold"><BedDouble className="size-4 text-muted-foreground" aria-hidden="true" />Room {roomNumbers}</span>
                      <small className="mt-0.5 flex items-center gap-1 text-muted-foreground">
                        <CalendarDays className="size-3" aria-hidden="true" />
                        {formatDay(b.checkIn)} to {formatDay(b.checkOut)} · {b.nights.length} {b.nights.length === 1 ? "night" : "nights"}
                      </small>
                    </TableCell>
                    <TableCell className="px-4 py-3.5 align-top">
                      <span className="flex flex-col items-start gap-1.5">
                        <Chip tone={STATUS_TONE[b.status] ?? "neutral"} className={PILL}><Dot />{STATUS[b.status]}</Chip>
                        <Chip tone={paidTone} className={PILL}><Dot />{STATUS_LABEL[paid].split(" (")[0]}</Chip>
                      </span>
                    </TableCell>
                    <TableCell className="px-4 py-3.5 text-right align-top tabular-nums max-md:hidden">
                      <strong className="text-base">{rupees(total)}</strong>
                    </TableCell>
                    <TableCell className="px-4 py-3.5 text-right align-top">
                      {canEdit && (
                        <Button variant="ghost" type="button" aria-label={`Open ${b.guestName}`} className="text-primary hover:bg-primary/10" onClick={() => go(`booking/edit/${b.id}`)}>
                          Open<ChevronRight className="size-4" aria-hidden="true" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {/* The footer of the table: how many are shown, how many to a page, and the page buttons. */}
          <Pager className="mt-0 border-t border-line bg-wash px-4 py-3" paged={paged} size={size} onPage={setPage} onSize={(n) => { setSize(n); setPage(1); }} what="bookings" />
        </div>
      )}
    </section>
  );
}

function BookingForm({ data, today, existing, start, done }: { data: Data; today: string; existing?: BookingRecord; start?: { roomId?: string; day?: string }; done: () => void }) {
  const profile = data.profile ?? { gstRegistered: false, pricesIncludeGst: false };
  const settings = { gstRegistered: profile.gstRegistered, pricesIncludeGst: profile.pricesIncludeGst };
  const startRoom = existing ? singleRoomId(existing.nights) : null;
  const canGuests = data.permissions.includes("guest.edit");
  const [rows, setRows] = useState<GuestRow[]>(() => initialRows(existing, data.guests));
  const [mainKey, setMainKey] = useState(() => rows.find((r) => r.main)?.key ?? rows[0]!.key);
  const [asking, setAsking] = useState<{ key: string; text: string } | null>(null);
  const change = (key: string, patch: Partial<GuestRow>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const mainRow = rows.find((r) => r.key === mainKey) ?? rows[0]!;
  const [checkIn, setCheckIn] = useState(existing?.checkIn ?? (start?.day && start.day >= today ? start.day : today));
  const [checkOut, setCheckOut] = useState(existing?.checkOut ?? addDays(start?.day && start.day >= today ? start.day : today, 1));
  const [roomId, setRoomId] = useState(startRoom ?? start?.roomId ?? "");
  const [price, setPrice] = useState(existing ? String(existing.nights[0]!.pricePaise / 100) : "");
  const [error, setError] = useState("");
  // After the first try to save, every field is checked as it changes, so a message goes away as soon as the field is right.
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [paidNow, setPaidNow] = useState("");
  const [paidBy, setPaidBy] = useState<Method>("cash");
  const [advanceOk, setAdvanceOk] = useState(false);
  // Optional: drawn on the screen with the guest's agreement, and sent with the booking.
  const [signature, setSignature] = useState<Uint8Array | null>(null);
  const [signatureConsent, setSignatureConsent] = useState(false);
  const paidNowPaise = paidNow.trim() === "" ? 0 : parseRupees(paidNow);

  const moved = existing !== undefined && startRoom === null; // the stay already moves between rooms
  const free = useMemo(
    () => freeRooms(data.rooms, data.bookings, checkIn, checkOut, existing?.id, repairBlocks(data.roomStatus), data.hotel?.timeZone)
      .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
    [data.rooms, data.bookings, data.roomStatus, data.hotel?.timeZone, checkIn, checkOut, existing?.id],
  );
  const [typeId, setTypeId] = useState("");
  const blocks = useMemo(() => repairBlocks(data.roomStatus), [data.roomStatus]);
  const perType = useMemo(
    () => availabilityByType(data.rooms, data.roomTypes, data.bookings, checkIn, checkOut, blocks, existing?.id, data.hotel?.timeZone),
    [data.rooms, data.roomTypes, data.bookings, data.hotel?.timeZone, checkIn, checkOut, blocks, existing?.id],
  );
  const shown = typeId ? free.filter((r) => r.roomTypeId === typeId) : free;
  const suggestions = useMemo(
    () => typeId && checkOut > checkIn && shown.length === 0 ? suggestAlternatives(data.rooms, data.roomTypes, data.bookings, typeId, checkIn, checkOut, blocks, existing?.id) : [],
    [typeId, shown.length, data.rooms, data.roomTypes, data.bookings, checkIn, checkOut, blocks, existing?.id],
  );
  const warnOf = (id: string) => roomWarning(data.roomStatus.find((s) => s.id === id)?.status, checkIn, today);
  const room = data.rooms.find((r) => r.id === roomId);
  const roomChosen = free.find((r) => r.id === roomId);
  const charged = price.trim() === "" ? (room?.pricePaise ?? 0) : parseRupees(price);
  const validDates = nightsBetween(checkIn, checkOut).length > 0 && checkOut > checkIn;

  // The nights as they would be saved. Nights already agreed keep their price when only dates change.
  const nights = useMemo(() => {
    if (!validDates) return null;
    if (existing && moved) {
      // New nights of a stay that moves between rooms are priced and roomed like its nearest night.
      const first = existing.nights[0]!;
      const last = existing.nights[existing.nights.length - 1]!;
      return reshapeNights(existing.nights, checkIn, checkOut, (dates) => dates.map((date) => ({ ...(date < existing.checkIn ? first : last), date })));
    }
    if (!room || charged === null) return null;
    const build = (dates: string[]) => buildNightsFor({ room, settings, dates, chargedPaise: charged });
    if (!existing) return buildNights({ room, settings, checkIn, checkOut, chargedPaise: charged });
    const repriced = roomId !== startRoom || charged !== existing.nights[0]!.pricePaise;
    return reshapeNights(existing.nights, checkIn, checkOut, build, !repriced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validDates, room, charged, checkIn, checkOut, roomId, existing, moved, profile.gstRegistered, profile.pricesIncludeGst]);
  const totals = nights ? bookingTotals(nights) : null;

  // A foreign guest's passport number is asked with the Form C details and is the ID number, so it is not typed twice.
  const passportOrTyped = (r: GuestRow) => (isForeign(r.nationality) && r.idType === "passport" ? (r.passportNo ?? "") : r.idNumber);

  /** What the form holds, as the checks in src/shared/booking-validation.ts want it. */
  const formInput = (): BookingInput => {
    const known = mainRow.guestId ? data.guests.find((g) => g.id === mainRow.guestId) : undefined;
    return {
      guests: rows.map((r) => ({
        key: r.key, name: r.name, phone: r.phone, address: r.address, nationality: r.nationality ?? "Indian", foreign: r,
        idType: r.idType, idTypeOther: r.idTypeOther, idNumber: passportOrTyped(r), photosPicked: r.photos.length,
      })),
      mainKey, canGuests,
      // The main guest's ID is asked for a new booking, and when an old one has its guests or ID changed.
      askId: !existing || rows.some((r) => r.idTouched) || rows.length !== (existing.guests?.length ?? 1),
      mainSavedLast4: known && known.idType === mainRow.idType ? savedLast4Of(known) : "",
      mainSavedPhotos: (known?.idPhotos ?? 0) + (known ? data.pendingPhotos.get(known.id) ?? 0 : 0),
      photosOff: data.noPhotos,
      checkIn, checkOut, earliestCheckIn: !existing || checkIn !== existing.checkIn ? today : undefined, needsRoom: !moved, roomFree: Boolean(roomChosen),
      priceTyped: price, priceAsked: Boolean(room && !moved),
      paidNow, paidAsked: !existing && data.permissions.includes("payment.record"), totalPaise: totals?.totalPaise ?? null, advanceOk,
      signature: Boolean(signature) && !data.noPhotos, signatureConsent,
    };
  };
  const errors = attempted ? validateBooking(formInput()) : {};
  const problems = Object.keys(errors).length;
  /** The fields in the order they are on the screen, so that the person is taken to the topmost wrong one. */
  const fieldOrder = () => [
    ...rows.flatMap((r) => [...["name", "phone", "address", "nationality"], ...FOREIGN_FIELDS.map((f) => f.key), "idType", "idTypeOther", "idNumber", "photos"].map((f) => `${r.key}.${f}`)),
    "checkIn", "checkOut", "room", "price", "paidNow", "advanceOk", "signatureConsent",
  ];

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    // Every field is checked, and each wrong one is marked where it is. The person is taken to the first of them.
    const found = validateBooking(formInput());
    setAttempted(true);
    if (Object.keys(found).length) return goToField(firstInvalid(found, fieldOrder())!);
    if (!nights) return setError("Choose a room.");
    if (charged === null) return setError("Enter the price as rupees, like 1500 or 1500.50.");
    if (moved && !freeRoomsForMoved(nights)) return setError("A room of this stay is not free on the new dates.");
    const record: Record<string, unknown> = {
      id: existing?.id ?? newId(), status: existing?.status ?? "booked", guestName: mainRow.name.trim(), guestPhone: mainRow.phone.trim(),
      guestAddress: mainRow.address.trim(), checkIn, checkOut, nights,
      ...(existing?.guests && !canGuests ? { guests: existing.guests } : {}), // someone without the guest permission leaves guests alone
    };
    const problem = checkShape(record as never);
    if (problem) return setError(problem);
    setSaving(true);
    try {
      const store = new Store(localDb());
      if (canGuests) {
        // Each guest is saved first, so the server knows them before the booking that lists them.
        const links: { guestId: string; main: boolean }[] = [];
        for (const r of rows) {
          const known = r.guestId ? data.guests.find((g) => g.id === r.guestId) : undefined;
          const details = foreignOf(r);
          const typed = passportOrTyped(r);
          const same = known && known.name === r.name.trim() && known.phone === r.phone.trim() && known.address === r.address.trim()
            && JSON.stringify(foreignOf(known)) === JSON.stringify(details)
            && (known.idType ?? "") === r.idType && (known.idTypeOther ?? "") === r.idTypeOther.trim() && !typed.trim();
          const id = r.guestId ?? newId();
          // The typed ID number goes to the server with the guest, which keeps it encrypted. It is not kept in a snapshot.
          if (!same) await store.save("guests", { ...(known ?? {}), id, name: r.name.trim(), phone: r.phone.trim(), address: r.address.trim(), ...details, idType: r.idType, idTypeOther: r.idTypeOther.trim(), ...(typed.trim() ? { idNumber: typed.trim() } : {}) } as never);
          links.push({ guestId: id, main: r.key === mainRow.key });
          for (const photo of r.photos) await queueIdPhoto(localDb(), id, photo); // each waits sealed on the device until it is sent
        }
        record.guests = links;
      }
      await store.save("bookings", record as never);
      if (signature) await queueSignature(localDb(), record.id as string, signature); // waits sealed on the device until it is sent
      if (!existing && paidNowPaise) {
        const user = (await localDb().meta.get("user"))?.value as { name?: string } | undefined;
        await store.save("payments", { id: newId(), bookingId: record.id, kind: "payment", amountPaise: paidNowPaise, method: paidBy, paidOn: today, note: "Paid when booked", reason: "", recordedByName: user?.name ?? "" } as never);
      }
      done();
    } catch {
      setError("This could not be saved on the device. Try again.");
      setSaving(false);
    }
  }
  // A stay that moves rooms keeps each night's room, so every night must still be free.
  function freeRoomsForMoved(list: NonNullable<typeof nights>) {
    return list.every((n) => freeRooms(data.rooms.filter((r) => r.id === n.roomId), data.bookings, n.date, addDays(n.date, 1), existing?.id, [], data.hotel?.timeZone).length === 1);
  }

  return (
    <>
    {existing && <BookingHeader booking={existing} data={data} />}
    <div id="booking-details" className="scroll-mt-44" />
    <form onSubmit={save} noValidate aria-label={existing ? "Edit booking" : "New booking"}>
      <h2 className={existing ? "sr-only" : undefined}>{existing ? `Booking of ${existing.guestName}` : "New booking"}</h2>
      {(problems > 0 || error) && (
        <Notice tone="error" role="alert">
          {problems > 0 ? `${problems === 1 ? "One field needs" : `${problems} fields need`} fixing before this can be saved. ${problems === 1 ? "It is" : "They are"} marked in red.` : error}
        </Notice>
      )}
      <div className="booking-grid">
        <div className="booking-main">
      <section className="form-section"><h3>Guests</h3>
      {rows.map((r, i) => {
        const label = (what: string) => (i === 0 ? what : `Guest ${i + 1} ${what.toLowerCase()}`);
        const matches = asking?.key === r.key ? findGuests(data.guests.filter((g) => !rows.some((o) => o.guestId === g.id)), asking.text) : [];
        return (
          <fieldset key={r.key} className="plain guest-row">
            {i > 0 && <legend>Guest {i + 1}</legend>}
            {canGuests && (
              <Labeled as="div">
                <label>
                  <span>{i === 0 ? "Find a returning guest" : `Find a returning guest for guest ${i + 1}`}</span>
                  <input type="search" value={asking?.key === r.key ? asking.text : ""} onChange={(e) => setAsking({ key: r.key, text: e.target.value })} placeholder="Name or phone" />
                </label>
                {matches.length > 0 && (
                  <List aria-label="Returning guests">
                    {matches.map((g) => (
                      <li key={g.id}>
                        <div><strong>{g.name}</strong><span>{g.phone}</span></div>
                        <Button variant="secondary" type="button" onClick={() => { change(r.key, { guestId: g.id, name: g.name, phone: g.phone, address: g.address, ...foreignOf(g), idType: (g.idType ?? "") as IdTypeOrNone, idTypeOther: g.idTypeOther ?? "", idNumber: "", photos: [], idTouched: true }); setAsking(null); }}>
                          Use {g.name}
                        </Button>
                      </li>
                    ))}
                  </List>
                )}
              </Labeled>
            )}
            <Labeled as="div"><label><span>{label("Guest name")}</span><input value={r.name} {...invalid(`${r.key}.name`, errors)} onChange={(e) => change(r.key, { name: e.target.value })} maxLength={120} autoComplete="off" /></label><FieldError name={`${r.key}.name`} errors={errors} /></Labeled>
            <Labeled as="div"><label><span>{label("Phone")}</span><input value={r.phone} {...invalid(`${r.key}.phone`, errors)} onChange={(e) => change(r.key, { phone: e.target.value })} inputMode="tel" type="tel" maxLength={30} /></label><FieldError name={`${r.key}.phone`} errors={errors} /></Labeled>
            <Labeled as="div"><label><span>{label("Address")}</span><input value={r.address} {...invalid(`${r.key}.address`, errors)} onChange={(e) => change(r.key, { address: e.target.value })} maxLength={300} /></label><FieldError name={`${r.key}.address`} errors={errors} /></Labeled>
            <Labeled as="div"><label><span>{label("Nationality")}</span><input value={r.nationality ?? "Indian"} {...invalid(`${r.key}.nationality`, errors)} onChange={(e) => change(r.key, { nationality: e.target.value })} maxLength={60} /></label><FieldError name={`${r.key}.nationality`} errors={errors} /></Labeled>
            {isForeign(r.nationality) && (
              <fieldset className="plain" aria-label={`${label("Form C details")}`}>
                <legend>Passport and visa details, for Form C</legend>
                <Notice>{FORM_C_NOTICE}</Notice>
                {FOREIGN_FIELDS.map((f) => (
                  <Labeled as="div" key={f.key}>
                    <label>
                      <span>{label(f.label)}{f.required ? " (required)" : ""}</span>
                      <input type={f.kind === "date" ? "date" : "text"} value={r[f.key] ?? ""} maxLength={f.max} {...invalid(`${r.key}.${f.key}`, errors)} onChange={(e) => change(r.key, { [f.key]: e.target.value })} />
                    </label>
                    <FieldError name={`${r.key}.${f.key}`} errors={errors} />
                  </Labeled>
                ))}
              </fieldset>
            )}
            {canGuests && (() => {
              const known = r.guestId ? data.guests.find((g) => g.id === r.guestId) : undefined;
              return (
                <GuestIdSection
                  index={i} row={r} label={label} guestId={r.guestId} canReveal={data.permissions.includes("guest.view_id")}
                  change={(patch) => change(r.key, patch)}
                  savedPhotos={(known?.idPhotos ?? 0) + (known ? data.pendingPhotos.get(known.id) ?? 0 : 0)} erasedPhotos={known?.idPhotosErased ?? 0}
                  savedLast4={known && known.idType === r.idType ? savedLast4Of(known) : ""}
                  passportInForm={isForeign(r.nationality)}
                  photosOff={data.noPhotos} canOpenSettings={data.permissions.includes("hotel.edit")}
                  fieldKey={r.key} errors={errors}
                />
              );
            })()}
            {canGuests && rows.length > 1 && (
              <>
                <Switch>
                  <span>Main guest (on the bill)</span>
                  <input type="radio" name="main-guest" aria-label={`Main guest: guest ${i + 1}`} checked={r.key === mainRow.key} onChange={() => setMainKey(r.key)} />
                </Switch>
                <Button variant="secondary" type="button" onClick={() => { setRows(rows.filter((o) => o.key !== r.key)); if (r.key === mainKey) setMainKey(rows.find((o) => o.key !== r.key)!.key); }}>
                  Remove guest {i + 1}
                </Button>
              </>
            )}
          </fieldset>
        );
      })}
      {canGuests && rows.length < 20 && (
        <p><Button variant="secondary" type="button" onClick={() => setRows([...rows, { key: newId(), name: "", phone: "", address: "", nationality: "Indian", idType: "", idTypeOther: "", idNumber: "", photos: [] }])}>Add another guest</Button></p>
      )}
      </section>
      <section className="form-section" aria-label="Signature">
        <h3>Signature <small className="font-normal text-muted-foreground">(optional)</small></h3>
        {data.noPhotos ? <PhotosOffNotice canOpenSettings={data.permissions.includes("hotel.edit")} what="Signatures" /> : <SignaturePad onChange={setSignature} label="The guest's signature" />}
        {signature && !data.noPhotos && (
          <Switch>
            <span>The guest agrees to the signature being kept</span>
            <input type="checkbox" checked={signatureConsent} {...invalid("signatureConsent", errors)} onChange={(e) => setSignatureConsent(e.target.checked)} />
          </Switch>
        )}
        {signature && !data.noPhotos && (
          <FieldError name="signatureConsent" errors={errors} />
        )}
      </section>
      <section className="form-section"><h3>Stay</h3>
      <Labeled as="div"><label><span>Check-in date</span><input type="date" value={checkIn} min={!existing || checkIn !== existing.checkIn ? today : undefined} {...invalid("checkIn", errors)} onChange={(e) => setCheckIn(e.target.value)} /></label><FieldError name="checkIn" errors={errors} /></Labeled>
      <Labeled as="div"><label><span>Checkout date</span><input type="date" value={checkOut} min={checkIn ? addDays(checkIn, 1) : undefined} {...invalid("checkOut", errors)} onChange={(e) => setCheckOut(e.target.value)} /></label><FieldError name="checkOut" errors={errors} /></Labeled>
      {moved ? (
        <p>This stay moves between rooms. Its rooms stay as they are; the dates and details can change.</p>
      ) : (
        <Labeled as="div">
          <label>
            <span>Room type</span>
            <select value={typeId} onChange={(e) => { setTypeId(e.target.value); setRoomId(""); setPrice(""); }}>
              <option value="">Any type</option>
              {perType.map((t) => <option key={t.typeId} value={t.typeId}>{t.name}: {t.free.length} free of {t.total}</option>)}
            </select>
          </label>
          <label>
            <span>Room (only rooms free on these dates)</span>
            <select value={roomId} {...invalid("room", errors)} onChange={(e) => { setRoomId(e.target.value); setPrice(""); }}>
              <option value="">Choose a room</option>
              {shown.map((r) => { const w = warnOf(r.id); return <option key={r.id} value={r.id}>Room {r.number}{w ? ` (${w})` : ""}</option>; })}
            </select>
          </label>
          <FieldError name="room" errors={errors} />
          {shown.length === 0 && validDates && <small>{typeId ? "No room of this type is free on these dates." : "No room is free on these dates."}</small>}
          {suggestions.length > 0 && (
            <ul aria-label="Other ways to book">
              {suggestions.map((s) => (
                <li key={`${s.kind}-${s.typeId}`}>
                  {s.kind === "other-type" ? `A ${s.typeName} room is free for all ${s.nights} nights. ` : `A ${s.typeName} room is free for ${s.nights} ${s.nights === 1 ? "night" : "nights"}, until ${s.checkOut}. `}
                  <Button variant="secondary" type="button" onClick={() => { if (s.kind === "other-type") setTypeId(s.typeId); else setCheckOut(s.checkOut); setRoomId(""); }}>
                    {s.kind === "other-type" ? `Show ${s.typeName} rooms` : `Use ${s.checkOut} as checkout`}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Labeled>
      )}
      </section>
      <section className="form-section"><h3>Price and payment</h3>
      {room && !moved && (
        <Labeled as="div">
          <label>
            <span>Price per night (₹) {profile.pricesIncludeGst ? "including GST" : "before GST"}</span>
            <input value={price} inputMode="decimal" placeholder={String(room.pricePaise / 100)} {...invalid("price", errors)} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <FieldError name="price" errors={errors} />
          <small>Listed price: {rupees(room.pricePaise)} per night. Leave empty to charge the listed price.</small>
        </Labeled>
      )}
      {!existing && (data.permissions.includes("payment.record")) && (
        <>
          <Labeled as="div"><label><span>Paid now (₹), leave empty for none</span><input value={paidNow} inputMode="decimal" {...invalid("paidNow", errors)} onChange={(e) => setPaidNow(e.target.value)} /></label><FieldError name="paidNow" errors={errors} /></Labeled>
          <Segmented label="Paid now by" value={paidBy} onChange={setPaidBy} options={METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))} />
          {paidNowPaise !== null && totals && paidNowPaise > totals.totalPaise && (
            <>
              <Switch><span>This is more than the total. Record the extra as an advance</span><input type="checkbox" checked={advanceOk} {...invalid("advanceOk", errors)} onChange={(e) => setAdvanceOk(e.target.checked)} /></Switch>
              <FieldError name="advanceOk" errors={errors} />
            </>
          )}
        </>
      )}
      </section>
        </div>
        <Card as="aside" className="booking-summary"><h3>Booking summary</h3>
      {nights && totals && (
        <table aria-label="Total">
          <tbody>
            <tr><th scope="row">Room price ({nights!.length} {nights!.length === 1 ? "night" : "nights"}, before GST)</th><td>{rupees(totals.basePaise)}</td></tr>
            <tr><th scope="row">GST</th><td>{rupees(totals.gstPaise)}</td></tr>
            <tr><th scope="row">Amount to pay</th><td><strong>{rupees(totals.totalPaise)}</strong></td></tr>
          </tbody>
        </table>
      )}
      {existing && data.waiting.has(existing.id) && <p>This booking is not confirmed yet. It is waiting to reach the server.</p>}
        <Actions>
      <Button type="submit" disabled={saving}>{existing ? "Save changes" : "Save booking"}</Button>
      <Button variant="secondary" type="button" onClick={done}>Cancel</Button>
        </Actions>
        </Card>
      </div>
    </form>
    {existing && (
      // The same width as the form's sections, so that the page reads as one column with the summary beside it.
      <div className="booking-grid">
        <div className="booking-main">
          <div id="booking-stay" className="grid gap-5"><StayChanges booking={existing} data={data} /><CancelPanel booking={existing} data={data} today={today} /></div>
          <div id="booking-bill"><BillPanel booking={existing} data={data} /></div>
          <div id="booking-payments">
            <PaymentsPanel booking={existing} payments={data.payments} canRecord={data.permissions.includes("payment.record")} canRefund={data.permissions.includes("payment.refund")} today={today} />
          </div>
        </div>
      </div>
    )}
    </>
  );
}


type ForeignInput = { nationality?: string } & Partial<Record<ForeignKey, string>>;
const foreignOf = (g: ForeignInput): ForeignInput => ({ nationality: g.nationality, ...Object.fromEntries(FOREIGN_KEYS.map((k) => [k, g[k] ?? ""])) });

interface GuestRow extends ForeignInput {
  key: string;
  guestId?: string;
  name: string;
  phone: string;
  address: string;
  main?: boolean;
  idType: IdTypeOrNone;
  idTypeOther: string;
  /** Typed in this form. Empty when the guest's number is already saved. */
  idNumber: string;
  /** Photos chosen in this form, shrunk, waiting to be saved with the guest. */
  photos: Uint8Array[];
  /** The ID part was changed here, so the booking must have its ID details complete. */
  idTouched?: boolean;
}

const SECTIONS = [["booking-details", "Details"], ["booking-stay", "Stay"], ["booking-bill", "Bill"], ["booking-payments", "Payments"]] as const;

/** The top of an open booking: who, where, when, what it comes to and what is still due, and a bar that jumps to each part. */
export function BookingHeader({ booking, data }: { booking: BookingRecord; data: Data }) {
  const [here, setHere] = useState<string>(SECTIONS[0][0]);
  const numbers = new Map(data.rooms.map((r) => [r.id, r.number]));
  const roomNumbers = [...new Set(booking.nights.map((n) => numbers.get(n.roomId) ?? "?"))].join(", ");
  const total = totalsOf(booking).totalPaise;
  const bal = balance(total, data.payments.filter((p) => p.bookingId === booking.id));
  const tone: ChipTone = booking.status === "checked_in" ? "good" : booking.status === "cancelled" || booking.status === "no_show" ? "warning" : "neutral";
  const owing = bal.duePaise > 0;
  return (
    <Card as="section" className="booking-head" aria-label="Booking summary">
      <div className="min-w-0">
        <p className="booking-name flex flex-wrap items-center gap-2"><strong>{booking.guestName}</strong> <Chip tone={tone}>{STATUS[booking.status]}</Chip></p>
        <p className="mt-1 text-sm text-muted-foreground">Room {roomNumbers} · {formatDay(booking.checkIn)} to {formatDay(booking.checkOut)} ({booking.nights.length} {booking.nights.length === 1 ? "night" : "nights"})</p>
      </div>
      <dl className="booking-figures">
        <div><dt>Booking total</dt><dd>{rupees(total)}</dd></div>
        <div><dt>{bal.duePaise < 0 ? "Paid in advance" : "Balance due"}</dt><dd className={owing ? "text-danger-700" : undefined}>{rupees(Math.abs(bal.duePaise))}</dd></div>
      </dl>
      <Tabs className="booking-tabs mb-0 max-md:flex-nowrap max-md:overflow-x-auto" aria-label="Booking sections">
        {SECTIONS.map(([id, label]) => (
          <Button variant="secondary" key={id} type="button" aria-current={here === id ? "true" : undefined} onClick={() => { setHere(id); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>{label}</Button>
        ))}
      </Tabs>
    </Card>
  );
}

/** The guests to start the form with: the booking's own, or one empty row. */
function initialRows(existing: BookingRecord | undefined, guests: GuestRecord[]): GuestRow[] {
  if (!existing) return [{ key: newId(), name: "", phone: "", address: "", nationality: "Indian", idType: "", idTypeOther: "", idNumber: "", photos: [] }];
  const linked = (existing.guests ?? []).flatMap((link) => {
    const g = guests.find((x) => x.id === link.guestId);
    return g ? [{ key: g.id, guestId: g.id, name: g.name, phone: g.phone, address: g.address, ...foreignOf(g), main: link.main, idType: (g.idType ?? "") as IdTypeOrNone, idTypeOther: g.idTypeOther ?? "", idNumber: "", photos: [] }] : [];
  });
  // Made before guests were kept as records (or its guests are not on this device): the booking's own details.
  if (!linked.length) return [{ key: newId(), name: existing.guestName, phone: existing.guestPhone, address: existing.guestAddress, main: true, idType: "", idTypeOther: "", idNumber: "", photos: [] }];
  return linked;
}
