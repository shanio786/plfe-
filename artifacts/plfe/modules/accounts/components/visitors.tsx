"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, RotateCw, ScanLine, UserPlus, X } from "lucide-react";
import { api } from "@/lib/client";
import { L } from "@/lib/labels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag, useAdmin } from "@/modules/core/components/shared";
import { A, EmptyBox, ErrorBox, PickSelect, Section, useOp } from "./util";

const V = A.vis;
const TH = "h-8 whitespace-nowrap border-b bg-card px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground";
type Row = { id: string; ticket: string; name: string; phone: string; email: string | null; city: string | null; source: string; registeredAt: string; checkedInAt: string | null; gate: string | null };
type View = {
  events: { id: string; code: string; name: string; startDate: string }[];
  eventId: string | null;
  gates: { id: string; name: string; type: string }[];
  rows: Row[]; total: number;
  summary: { registered: number; admitted: number; notArrived: number; turnout: number | null; byGate: { gate: string; admitted: number }[] } | null;
};
const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—";

/** The gate screen. On the day of an expo this is open on a tablet at the door
 * and nothing else matters: one box, scan or type, and an answer big enough to
 * read at arm's length while somebody waits. */
export function VisitorsSection() {
  const { company, can } = useAdmin();
  const run = useOp();
  const [eventId, setEventId] = useState<string | null>(null);
  const [gateId, setGateId] = useState<string | null>(null);
  const [state, setState] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [data, setData] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [answer, setAnswer] = useState<{ tone: "in" | "already" | "no"; title: string; detail: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [walkIn, setWalkIn] = useState(false);
  const scan = useRef<HTMLInputElement>(null);
  const mayAdmit = can("accounts.visitor.checkin");

  useEffect(() => {
    let live = true;
    setError(null);
    const p = new URLSearchParams();
    if (eventId) p.set("eventId", eventId);
    if (state) p.set("state", state);
    if (q.trim()) p.set("q", q.trim());
    api<View>(`/${company}/accounts/visitors?${p}`)
      .then((d) => { if (!live) return; setData(d); if (!eventId && d.eventId) setEventId(d.eventId); })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [company, eventId, state, q, tick]);

  useEffect(() => { if (mayAdmit) scan.current?.focus(); }, [mayAdmit, data?.eventId]);

  async function admit(search: string) {
    if (!search.trim() || !eventId) return;
    setBusy(true); setAnswer(null);
    try {
      const r: any = await run("visitors", { operation: "check-in", eventId, search: search.trim(), outletId: gateId }, "");
      setAnswer(r.admitted
        ? { tone: "in", title: r.name, detail: `${V.admitted} · ${r.ticket}` }
        : { tone: "already", title: r.name, detail: r.message });
      setTick((t) => t + 1);
    } catch (e: any) {
      setAnswer({ tone: "no", title: V.notFound, detail: e.message });
    } finally {
      setBusy(false);
      if (scan.current) { scan.current.value = ""; scan.current.focus(); }
    }
  }

  /** A walk-in is standing at the door, so registering them admits them in the
   * same movement, and the banner tells the staff their ticket for the day. */
  async function admitWalkIn(v: { id: string; name: string; ticket: string; alreadyRegistered?: boolean }) {
    if (!eventId) return;
    setBusy(true);
    try {
      const r: any = await run("visitors", { operation: "check-in", eventId, visitorId: v.id, outletId: gateId }, "");
      setAnswer(r.admitted
        ? { tone: "in", title: r.name, detail: `${V.admitted} · ${V.ticketIs} ${r.ticket}` }
        : { tone: "already", title: r.name, detail: r.message });
    } catch (e: any) {
      setAnswer({ tone: "no", title: v.name, detail: e.message });
    } finally { setBusy(false); setTick((t) => t + 1); }
  }

  if (error) return <ErrorBox error={error} retry={() => setTick((t) => t + 1)} />;
  if (!data) return <Skeleton className="h-80" />;
  if (!data.events.length) return (
    <Section title={A.nav.visitors}><EmptyBox icon={<ScanLine className="mx-auto mb-2 h-6 w-6 text-muted-foreground/50" />}
      title={V.noEvent} body={V.noEventBody} /></Section>
  );
  const s = data.summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-md border bg-card px-3 py-2.5">
        <PickSelect value={eventId} onChange={(v) => { setEventId(v); setAnswer(null); }} className="h-9 w-72" testId="select-visitor-event"
          options={data.events.map((e) => ({ value: e.id, label: `${e.code} · ${e.name}` }))} />
        {data.gates.length > 0 && (
          <PickSelect value={gateId} onChange={setGateId} allowNone placeholder={V.gate} className="h-9 w-52" testId="select-visitor-gate"
            options={data.gates.map((g) => ({ value: g.id, label: g.name }))} />
        )}
        <div className="ml-auto flex items-center gap-5">
          <Count label={V.registered} value={s?.registered} />
          <Count label={V.inside} value={s?.admitted} strong />
          <Count label={V.toCome} value={s?.notArrived} />
          {s?.turnout !== null && s !== null && <Count label={V.turnout} value={`${s.turnout}%`} />}
          <Button variant="ghost" size="icon" onClick={() => setTick((t) => t + 1)} title={L.common.retry}><RotateCw /></Button>
        </div>
      </div>

      {mayAdmit && (
        <Section title={V.gateTitle} right={<span className="text-xs text-muted-foreground">{gateId ? data.gates.find((g) => g.id === gateId)?.name : V.gateNone}</span>}>
          <div className="space-y-3 p-4">
            <div className="flex gap-2">
              <Input ref={scan} autoFocus disabled={busy} placeholder={V.scanHint} data-testid="input-scan"
                className="h-14 flex-1 text-lg font-mono tracking-wide"
                onKeyDown={(e) => { if (e.key === "Enter") void admit((e.target as HTMLInputElement).value); }} />
              <Button className="h-14 px-8 text-base" disabled={busy} data-testid="button-admit"
                onClick={() => void admit(scan.current?.value ?? "")}>{V.admit}</Button>
            </div>
            {answer && (
              <div data-testid="box-answer" className={`flex items-start gap-3 rounded-md border p-4 ${
                answer.tone === "in" ? "border-[hsl(142_60%_32%/0.4)] bg-[hsl(142_60%_32%/0.06)]"
                  : answer.tone === "already" ? "border-[hsl(38_92%_50%/0.45)] bg-[hsl(38_92%_50%/0.07)]"
                  : "border-destructive/40 bg-destructive/[0.04]"}`}>
                {answer.tone === "in" ? <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-[hsl(142_60%_28%)]" />
                  : answer.tone === "already" ? <Clock className="mt-0.5 h-6 w-6 shrink-0 text-[hsl(38_80%_38%)]" />
                  : <X className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />}
                <div className="min-w-0">
                  <div className="text-xl font-semibold leading-tight">{answer.title}</div>
                  <div className="mt-0.5 text-sm text-muted-foreground">{answer.detail}</div>
                </div>
              </div>
            )}
            <p className="text-xs text-muted-foreground">{V.gateNote}</p>
          </div>
        </Section>
      )}

      <Section
        title={V.list}
        right={
          <div className="flex items-center gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={V.search} className="h-8 w-56" data-testid="input-visitor-search" />
            <PickSelect value={state} onChange={setState} allowNone placeholder={V.all} className="h-8 w-40" testId="select-visitor-state"
              options={[{ value: "in", label: V.inside }, { value: "out", label: V.toCome }]} />
            {can("accounts.visitor.create") && (
              <Button variant="outline" size="sm" onClick={() => setWalkIn((w) => !w)} data-testid="button-walk-in">
                {walkIn ? <X /> : <UserPlus />}{walkIn ? L.common.close : V.walkIn}
              </Button>
            )}
          </div>
        }
      >
        {walkIn && eventId && <WalkInForm eventId={eventId} onRegistered={(v) => { setWalkIn(false); void admitWalkIn(v); }} />}
        {data.rows.length === 0 ? <EmptyBox title={V.nobody} body={V.nobodyBody} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="table-visitors">
              <thead><tr>
                <th className={`${TH} text-left`}>{V.ticket}</th><th className={`${TH} text-left`}>{A.f.name}</th>
                <th className={`${TH} text-left`}>{V.phone}</th><th className={`${TH} text-left`}>{V.city}</th>
                <th className={`${TH} text-left`}>{V.registeredAt}</th><th className={`${TH} text-left`}>{V.arrived}</th>
              </tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-0" data-testid={`row-visitor-${r.id}`}>
                    <td className="px-3 py-1.5 font-mono text-xs">{r.ticket}</td>
                    <td className="px-3 py-1.5">{r.name}{r.source === "GATE" && <span className="ml-1.5 text-[10px] uppercase text-muted-foreground">{V.walkInTag}</span>}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{r.phone}</td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground">{r.city ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs text-muted-foreground">{time(r.registeredAt)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5">
                      {r.checkedInAt
                        ? <span className="flex items-center gap-2"><Tag tone="ok">{V.in}</Tag><span className="font-mono text-xs">{time(r.checkedInAt)}</span>{r.gate && <span className="text-xs text-muted-foreground">{r.gate}</span>}</span>
                        : <Tag tone="muted">{V.toCome}</Tag>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {s && s.byGate.length > 1 && (
        <Section title={V.byGate}>
          <table className="w-full text-sm">
            <tbody>
              {s.byGate.map((g) => (
                <tr key={g.gate} className="border-b last:border-0">
                  <td className="px-3 py-1.5">{g.gate}</td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums">{g.admitted}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
    </div>
  );
}

function Count({ label, value, strong }: { label: string; value: unknown; strong?: boolean }) {
  return (
    <span className="text-center">
      <span className={`block font-mono text-xl tabular-nums leading-none ${strong ? "font-bold text-primary" : "font-semibold"}`}>{String(value ?? "—")}</span>
      <span className="mt-0.5 block text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{label}</span>
    </span>
  );
}

/** Somebody who turns up without registering. Same record, marked as a walk-in,
 * so the day's numbers count everybody who actually came. */
function WalkInForm({ eventId, onRegistered }: {
  eventId: string;
  onRegistered: (v: { id: string; name: string; ticket: string; alreadyRegistered?: boolean }) => void;
}) {
  const run = useOp();
  const [f, setF] = useState({ name: "", phone: "", city: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = f.name.trim().length >= 2 && f.phone.trim().length >= 5;
  return (
    <div className="space-y-2 border-b p-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={A.f.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="h-9" data-testid="input-walkin-name" /></Field>
        <Field label={V.phone}><Input value={f.phone} inputMode="tel" placeholder="03001234567" onChange={(e) => setF({ ...f, phone: e.target.value })} className="h-9 font-mono" data-testid="input-walkin-phone" /></Field>
        <Field label={V.city}><Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} className="h-9" data-testid="input-walkin-city" /></Field>
        <div className="flex items-end">
          <Button className="w-full" disabled={!ready || busy} data-testid="button-save-walkin" onClick={async () => {
            setBusy(true); setError(null);
            try {
              const r: any = await run("visitors", { operation: "register", eventId, name: f.name.trim(), phone: f.phone.trim(), city: f.city.trim() || null, source: "GATE" }, "");
              setF({ name: "", phone: "", city: "" });
              onRegistered(r);
            } catch (e: any) { setError(e.message); } finally { setBusy(false); }
          }}>{V.registerAndAdmit}</Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{V.walkInNote}</p>
      {error && <p className="text-sm text-destructive" data-testid="text-walkin-error">{error}</p>}
    </div>
  );
}

function Field({ label: l, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground">{l}</span>
      {children}
    </label>
  );
}
