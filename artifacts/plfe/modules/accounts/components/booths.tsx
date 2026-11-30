"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { LayoutGrid, Plus, RotateCw, X } from "lucide-react";
import { api, type RecordData } from "@/lib/client";
import { L } from "@/lib/labels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag, useAdmin } from "@/modules/core/components/shared";
import { date } from "@/modules/core/components/format";
import { A, AMOUNT_RE, Amt, ApprovalNotice, EmptyBox, ErrorBox, Money, PickSelect, Section, dec, fix4, label, useAll, useOp } from "./util";

const B = A.bt;
const TH = "h-8 whitespace-nowrap border-b bg-card px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground";
const STATE_TONE: Record<string, "ok" | "muted" | "bad" | "warn" | "brand" | "teal"> = {
  AVAILABLE: "muted", HELD: "warn", SOLD: "ok", WITHDRAWN: "bad",
};
const TILE: Record<string, string> = {
  AVAILABLE: "border-border bg-card hover:border-primary/50",
  HELD: "border-[hsl(38_92%_50%/0.45)] bg-[hsl(38_92%_50%/0.07)]",
  SOLD: "border-primary/45 bg-primary/[0.06]",
  WITHDRAWN: "border-dashed border-border bg-muted/40 text-muted-foreground",
};
type Booking = { id: string; status: string; party: string; rate: string; discount: string; agreedTotal: string; reservedUntil: string | null; invoice: { id: string; number: string | null; status: string; total: string } | null };
type Stand = { id: string; number: string; hall: string | null; type: string | null; areaSqm: string | null; rate: string; state: string; booking: Booking | null };
type View = { events: { id: string; code: string; name: string; status: string; startDate: string }[]; eventId: string | null; types: RecordData[]; rows: Stand[]; summary: any };
const today = () => new Date().toISOString().slice(0, 10);

/** The floor as it stands. An organiser looks at a hall, not at a list, so the
 * stands are laid out as the hall is and the colour says who holds what. */
export function BoothsSection() {
  const { company, can } = useAdmin();
  const run = useOp();
  const [eventId, setEventId] = useState<string | null>(null);
  const [data, setData] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [panel, setPanel] = useState<"stand" | "type" | null>(null);
  const [chosen, setChosen] = useState<Stand | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mayWrite = can("accounts.booth.create") || can("accounts.booth.update");

  useEffect(() => {
    let live = true;
    setError(null);
    api<View>(`/${company}/accounts/booths${eventId ? `?eventId=${eventId}` : ""}`)
      .then((d) => { if (!live) return; setData(d); if (!eventId && d.eventId) setEventId(d.eventId); })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [company, eventId, tick]);
  const reload = () => { setTick((t) => t + 1); setChosen(null); setPanel(null); };

  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton className="h-80" />;
  if (data.events.length === 0) return (
    <Section title={A.nav.booths}><EmptyBox icon={<LayoutGrid className="mx-auto mb-2 h-6 w-6 text-muted-foreground/50" />}
      title={B.noEvent} body={B.noEventBody} /></Section>
  );

  const halls = [...new Set(data.rows.map((r) => r.hall ?? ""))];
  const s = data.summary ?? {};

  return (
    <div className="space-y-4">
      {notice && <ApprovalNotice message={notice} onClose={() => setNotice(null)} />}

      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2.5">
        <PickSelect value={eventId} onChange={(v) => { setEventId(v); setChosen(null); }} className="h-8 w-72" testId="select-booth-event"
          options={data.events.map((e) => ({ value: e.id, label: `${e.code} · ${e.name}` }))} />
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
          <Stat label={B.stands} value={s.booths} />
          <Stat label={B.available} value={s.available} />
          <Stat label={B.held} value={s.held} />
          <Stat label={B.sold} value={s.soldBooths} />
          <span className="text-muted-foreground">{B.soldValue} <Money v={s.sold} strong className="ml-1" /></span>
          <span className="text-muted-foreground">{B.heldValue} <Money v={s.heldValue} className="ml-1" /></span>
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" size="icon" onClick={() => setTick((t) => t + 1)} title={L.common.retry}><RotateCw /></Button>
          {mayWrite && <>
            <Button variant="outline" size="sm" onClick={() => setPanel(panel === "type" ? null : "type")} data-testid="button-new-booth-type">{B.newType}</Button>
            <Button size="sm" onClick={() => { setChosen(null); setPanel(panel === "stand" ? null : "stand"); }} data-testid="button-new-booth"><Plus />{B.newStand}</Button>
          </>}
        </div>
      </div>

      {panel === "type" && mayWrite && data.eventId && (
        <BoothTypeForm eventId={data.eventId} types={data.types} onDone={reload} onCancel={() => setPanel(null)} />
      )}
      {panel === "stand" && mayWrite && data.eventId && (
        <StandForm eventId={data.eventId} types={data.types} onDone={reload} onCancel={() => setPanel(null)} />
      )}

      {data.rows.length === 0 ? (
        <Section title={B.floor}><EmptyBox title={B.noStands} body={B.noStandsBody} /></Section>
      ) : (
        <Section title={B.floor} right={<Legend />}>
          <div className="space-y-5 p-4">
            {halls.map((hall) => (
              <div key={hall}>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{hall || B.unassigned}</div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
                  {data.rows.filter((r) => (r.hall ?? "") === hall).map((stand) => (
                    <button key={stand.id} onClick={() => setChosen(stand)} data-testid={`tile-booth-${stand.id}`}
                      className={`rounded-md border p-2.5 text-left transition-colors ${TILE[stand.state]} ${chosen?.id === stand.id ? "ring-2 ring-primary/40" : ""}`}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono text-sm font-semibold">{stand.number}</span>
                        <span className="font-mono text-[10px] uppercase text-muted-foreground">{B.states[stand.state]}</span>
                      </div>
                      <div className="mt-1 truncate text-xs text-muted-foreground">{stand.booking?.party ?? stand.type ?? B.noType}</div>
                      <div className="mt-1"><Amt v={stand.booking?.agreedTotal ?? stand.rate} /></div>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {chosen && <StandPanel key={chosen.id} stand={chosen} eventId={data.eventId!} onDone={reload}
        onClose={() => setChosen(null)} onApproval={setNotice} run={run} company={company} />}
    </div>
  );
}

function Stat({ label: l, value }: { label: string; value: unknown }) {
  return <span className="text-muted-foreground">{l} <span className="ml-1 font-mono font-semibold text-foreground tabular-nums">{String(value ?? "—")}</span></span>;
}
function Legend() {
  return (
    <div className="flex gap-3 text-[10px] uppercase tracking-[0.06em] text-muted-foreground">
      {["AVAILABLE", "HELD", "SOLD", "WITHDRAWN"].map((k) => (
        <span key={k} className="flex items-center gap-1"><span className={`h-2.5 w-2.5 rounded-sm border ${TILE[k]}`} />{B.states[k]}</span>
      ))}
    </div>
  );
}

/** One stand: who holds it, what it is worth, and the two things that can be
 * done about it — raise its invoice, or let it go. */
function StandPanel({ stand, eventId, onDone, onClose, onApproval, run, company }: {
  stand: Stand; eventId: string; onDone: () => void; onClose: () => void;
  onApproval: (m: string) => void; run: ReturnType<typeof useOp>; company: string;
}) {
  const { can } = useAdmin();
  const parties = useAll("parties", can("accounts.party.read"));
  const chart = useAll("chart", can("accounts.chart.read"));
  const [partyId, setPartyId] = useState<string | null>(stand.booking ? null : null);
  const [rate, setRate] = useState(stand.rate);
  const [discount, setDiscount] = useState("0.0000");
  const [until, setUntil] = useState("");
  const [incomeId, setIncomeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const booking = stand.booking;
  const income = chart.rows.filter((a) => a.type === "INCOME" && a.active !== false && !a.isGroup);
  useEffect(() => { if (!incomeId && income.length) setIncomeId(String(income.find((a) => a.code === "4100")?.id ?? income[0].id)); }, [income.length]);
  const exhibitors = parties.rows.filter((p) => p.active !== false && (p.isExhibitor || p.isSponsor || p.isCustomer));
  const agreed = AMOUNT_RE.test(rate.trim()) && AMOUNT_RE.test(discount.trim()) ? dec(rate).minus(dec(discount)) : null;

  async function act(body: Record<string, unknown>, ok?: string) {
    setBusy(true); setError(null);
    try {
      const r: any = await run("bookings", body, ok);
      if (r?.approvalRequested) onApproval(r.message ?? A.a.approvalSent);
      onDone();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <Section title={`${B.stand} ${stand.number}${stand.hall ? ` · ${stand.hall}` : ""}`}
      right={<span className="flex items-center gap-2"><Tag tone={STATE_TONE[stand.state]}>{B.states[stand.state]}</Tag>
        <Button variant="ghost" size="sm" onClick={onClose}><X />{L.common.close}</Button></span>}>
      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-3">
          <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <Row label={B.type}>{stand.type ?? "—"}</Row>
            <Row label={B.area}>{stand.areaSqm ? `${dec(stand.areaSqm).toFixed(2)} ${B.sqm}` : "—"}</Row>
            <Row label={B.listRate}><Amt v={stand.rate} /></Row>
            {booking && <Row label={B.heldBy}>{booking.party}</Row>}
            {booking?.reservedUntil && <Row label={B.until}><span className="font-mono text-xs">{date(booking.reservedUntil)}</span></Row>}
            {booking?.invoice && <Row label={A.f.number}>
              <Link href={`/${company}/accounts/invoices?id=${booking.invoice.id}`} className="font-mono text-xs text-primary hover:underline">
                {booking.invoice.number ?? A.status.DRAFT}</Link>
              <span className="ml-2 text-[10px] uppercase text-muted-foreground">{A.status[booking.invoice.status] ?? booking.invoice.status}</span>
            </Row>}
          </div>

          {!booking && stand.state === "AVAILABLE" && can("accounts.booth.create") && (
            <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-4">
              <Field label={B.exhibitor} className="sm:col-span-2">
                <PickSelect value={partyId} onChange={setPartyId} className="w-full" testId="select-booking-party"
                  options={exhibitors.map((p) => ({ value: p.id, label: label(p) }))} />
              </Field>
              <Field label={B.rate}>
                <Input value={rate} inputMode="decimal" onChange={(e) => setRate(e.target.value)} className="h-8 text-right font-mono tabular-nums" data-testid="input-booking-rate" />
              </Field>
              <Field label={B.discount}>
                <Input value={discount} inputMode="decimal" onChange={(e) => setDiscount(e.target.value)} className="h-8 text-right font-mono tabular-nums" data-testid="input-booking-discount" />
              </Field>
              <Field label={B.until} className="sm:col-span-2">
                <Input type="date" value={until} min={today()} onChange={(e) => setUntil(e.target.value)} className="h-8" data-testid="input-booking-until" />
              </Field>
              <div className="sm:col-span-2 flex items-end">
                <Button className="w-full" disabled={!partyId || !agreed || busy}
                  onClick={() => void act({ eventId, boothId: stand.id, partyId, rate: fix4(dec(rate)), discount: fix4(dec(discount)), reservedUntil: until || null }, B.held)}
                  data-testid="button-hold-stand">{B.hold}</Button>
              </div>
            </div>
          )}

          {booking?.status === "RESERVED" && can("accounts.booth.invoice") && (
            <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <Field label={B.incomeAccount} hint={B.incomeHint}>
                <PickSelect value={incomeId} onChange={setIncomeId} className="w-full max-w-md" testId="select-booking-income"
                  options={income.map((a) => ({ value: a.id, label: label(a) }))} />
              </Field>
              <div className="flex items-end">
                <Button disabled={!incomeId || busy} onClick={() => void act({ id: booking.id, operation: "invoice", accountId: incomeId }, B.invoiced)}
                  data-testid="button-invoice-booking">{B.raiseInvoice}</Button>
              </div>
            </div>
          )}

          {booking && booking.status !== "CANCELLED" && can("accounts.booth.cancel") && (
            <div className="rounded-md border border-destructive/30 p-3">
              <ReleaseForm busy={busy} onRelease={(reason) => void act({ id: booking.id, operation: "cancel", reason }, B.released)} />
            </div>
          )}

          {error && <p className="text-sm text-destructive" data-testid="text-booth-error">{error}</p>}
        </div>

        <aside className="space-y-2 self-start rounded-md border bg-muted/30 p-3">
          <Row label={B.listRate}><Money v={stand.rate} /></Row>
          {booking ? <>
            <Row label={B.agreedRate}><Money v={booking.rate} /></Row>
            <Row label={B.discount}><Money v={booking.discount} /></Row>
            <div className="border-t pt-2"><Row label={B.agreed}><Money v={booking.agreedTotal} strong /></Row></div>
          </> : <>
            <Row label={B.discount}><Money v={AMOUNT_RE.test(discount.trim()) ? discount : null} /></Row>
            <div className="border-t pt-2"><Row label={B.agreed}><Money v={agreed ? fix4(agreed) : null} strong /></Row></div>
          </>}
          <p className="pt-1 text-xs leading-relaxed text-muted-foreground">{B.invoiceNote}</p>
        </aside>
      </div>
    </Section>
  );
}

function ReleaseForm({ busy, onRelease }: { busy: boolean; onRelease: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <div className="space-y-2">
      <Field label={B.release} hint={B.releaseHint}>
        <Textarea value={reason} rows={2} onChange={(e) => setReason(e.target.value)} data-testid="input-release-reason" />
      </Field>
      <Button variant="outline" size="sm" className="border-destructive/40 text-destructive hover:bg-destructive/5"
        disabled={reason.trim().length < 5 || busy} onClick={() => onRelease(reason.trim())} data-testid="button-release-stand">{B.release}</Button>
    </div>
  );
}

function BoothTypeForm({ eventId, types, onDone, onCancel }: { eventId: string; types: RecordData[]; onDone: () => void; onCancel: () => void }) {
  const run = useOp();
  const [f, setF] = useState({ code: "", name: "", areaSqm: "", rate: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = /^[A-Za-z0-9-]{1,30}$/.test(f.code.trim()) && f.name.trim() && AMOUNT_RE.test(f.rate.trim());
  return (
    <Section title={B.types} right={<Button variant="ghost" size="sm" onClick={onCancel}><X />{L.common.close}</Button>}>
      {types.length > 0 && (
        <table className="w-full text-sm">
          <thead><tr><th className={`${TH} text-left`}>{A.f.code}</th><th className={`${TH} text-left`}>{A.f.name}</th>
            <th className={`${TH} text-right`}>{B.area}</th><th className={`${TH} text-right`}>{B.rate}</th></tr></thead>
          <tbody>{types.map((t) => (
            <tr key={t.id} className="border-b last:border-0" data-testid={`row-booth-type-${t.id}`}>
              <td className="px-3 py-1.5 font-mono text-xs">{t.code}</td><td className="px-3 py-1.5">{t.name}</td>
              <td className="px-3 py-1.5 text-right font-mono text-xs">{t.areaSqm ? dec(t.areaSqm).toFixed(2) : "—"}</td>
              <td className="px-3 py-1.5 text-right"><Amt v={t.rate} /></td>
            </tr>))}
          </tbody>
        </table>
      )}
      <div className="grid gap-3 p-4 sm:grid-cols-5">
        <Field label={A.f.code}><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} className="h-8 font-mono" data-testid="input-type-code" /></Field>
        <Field label={A.f.name} className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="h-8" data-testid="input-type-name" /></Field>
        <Field label={`${B.area} (${B.sqm})`}><Input value={f.areaSqm} inputMode="decimal" onChange={(e) => setF({ ...f, areaSqm: e.target.value })} className="h-8 text-right font-mono" data-testid="input-type-area" /></Field>
        <Field label={B.rate}><Input value={f.rate} inputMode="decimal" onChange={(e) => setF({ ...f, rate: e.target.value })} className="h-8 text-right font-mono tabular-nums" data-testid="input-type-rate" /></Field>
        {error && <p className="text-sm text-destructive sm:col-span-5" data-testid="text-type-error">{error}</p>}
        <div className="sm:col-span-5">
          <Button size="sm" disabled={!ready || busy} data-testid="button-save-booth-type" onClick={async () => {
            setBusy(true); setError(null);
            try { await run("booth-types", { eventId, code: f.code.trim(), name: f.name.trim(), areaSqm: f.areaSqm.trim() || null, rate: fix4(dec(f.rate)) }); onDone(); }
            catch (e: any) { setError(e.message); } finally { setBusy(false); }
          }}>{L.common.save}</Button>
        </div>
      </div>
    </Section>
  );
}

function StandForm({ eventId, types, onDone, onCancel }: { eventId: string; types: RecordData[]; onDone: () => void; onCancel: () => void }) {
  const run = useOp();
  const [f, setF] = useState({ number: "", hall: "", typeId: null as string | null, rate: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const type = types.find((t) => t.id === f.typeId);
  const ready = /^[A-Za-z0-9/-]{1,30}$/.test(f.number.trim()) && (f.rate.trim() ? AMOUNT_RE.test(f.rate.trim()) : !!type);
  return (
    <Section title={B.newStand} right={<Button variant="ghost" size="sm" onClick={onCancel}><X />{L.common.close}</Button>}>
      <div className="grid gap-3 p-4 sm:grid-cols-5">
        <Field label={B.number}><Input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} className="h-8 font-mono" data-testid="input-stand-number" /></Field>
        <Field label={B.hall}><Input value={f.hall} onChange={(e) => setF({ ...f, hall: e.target.value })} className="h-8" data-testid="input-stand-hall" /></Field>
        <Field label={B.type}>
          <PickSelect value={f.typeId} onChange={(v) => setF({ ...f, typeId: v })} allowNone className="w-full" testId="select-stand-type"
            options={types.map((t) => ({ value: String(t.id), label: `${t.code} · ${t.name}` }))} />
        </Field>
        <Field label={B.rate} hint={type && !f.rate.trim() ? `${B.fromType} ${dec(type.rate).toFixed(2)}` : undefined}>
          <Input value={f.rate} inputMode="decimal" onChange={(e) => setF({ ...f, rate: e.target.value })} className="h-8 text-right font-mono tabular-nums" data-testid="input-stand-rate" />
        </Field>
        <Field label={B.notesShort}><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} className="h-8" data-testid="input-stand-notes" /></Field>
        {error && <p className="text-sm text-destructive sm:col-span-5" data-testid="text-stand-error">{error}</p>}
        <div className="sm:col-span-5">
          <Button size="sm" disabled={!ready || busy} data-testid="button-save-booth" onClick={async () => {
            setBusy(true); setError(null);
            try { await run("booths", { eventId, number: f.number.trim(), hall: f.hall.trim() || null, boothTypeId: f.typeId, rate: f.rate.trim() ? fix4(dec(f.rate)) : null, notes: f.notes.trim() || null }); onDone(); }
            catch (e: any) { setError(e.message); } finally { setBusy(false); }
          }}>{L.common.save}</Button>
        </div>
      </div>
    </Section>
  );
}

function Field({ label: l, hint, className = "", children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block space-y-1 ${className}`}>
      <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground">{l}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}
function Row({ label: l, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-baseline justify-between gap-3 border-b py-1 last:border-0"><span className="text-xs text-muted-foreground">{l}</span><span>{children}</span></div>;
}
