"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { RotateCw } from "lucide-react";
import { api } from "@/lib/client";
import { L } from "@/lib/labels";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag, useAdmin } from "@/modules/core/components/shared";
import { date } from "@/modules/core/components/format";
import { A, Amt, EmptyBox, ErrorBox, Money, PickSelect, Section, dec } from "./util";

const D = A.dash;
const TONE: Record<string, "ok" | "muted" | "bad" | "warn" | "brand" | "teal"> = {
  PLANNED: "muted", OPEN: "brand", RUNNING: "ok", CLOSED: "teal", CANCELLED: "bad",
};
type View = { events: { id: string; code: string; name: string; startDate: string }[]; eventId: string | null; dashboard: any };

/** One expo, everything about it. The owner opens this and should not have to
 * ask anybody a follow-up question. */
export function EventDashboardSection() {
  const { company } = useAdmin();
  const [eventId, setEventId] = useState<string | null>(null);
  const [data, setData] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    api<View>(`/${company}/accounts/event-dashboard${eventId ? `?eventId=${eventId}` : ""}`)
      .then((d) => { if (!live) return; setData(d); if (!eventId && d.eventId) setEventId(d.eventId); })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [company, eventId, tick]);

  if (error) return <ErrorBox error={error} retry={() => setTick((t) => t + 1)} />;
  if (!data) return <Skeleton className="h-80" />;
  if (!data.events.length) return <Section title={A.nav["event-dashboard"]}><EmptyBox title={D.noEvent} body={D.noEventBody} /></Section>;
  const d = data.dashboard;
  const e = d?.event, m = d?.money, b = d?.booths, bill = d?.billing, v = d?.visitors;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-md border bg-card px-3 py-2.5">
        <PickSelect value={eventId} onChange={setEventId} className="h-9 w-72" testId="select-dashboard-event"
          options={data.events.map((x) => ({ value: x.id, label: `${x.code} · ${x.name}` }))} />
        {e && <>
          <Tag tone={TONE[e.status] ?? "muted"}>{A.ev.statuses[e.status] ?? e.status}</Tag>
          <span className="text-xs text-muted-foreground">
            {[e.city, e.venue].filter(Boolean).join(" · ")} — <span className="font-mono">{date(e.startDate)}</span>
            {e.startDate !== e.endDate && <> – <span className="font-mono">{date(e.endDate)}</span></>}
          </span>
        </>}
        <Button variant="ghost" size="icon" className="ml-auto" onClick={() => setTick((t) => t + 1)} title={L.common.retry}><RotateCw /></Button>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Section title={D.money} className="lg:col-span-2">
          <div className="grid gap-x-6 gap-y-0 p-4 sm:grid-cols-2">
            <Line label={D.income}><Money v={m?.income} /></Line>
            <Line label={D.directCost}><Money v={m?.directCost} /></Line>
            <Line label={D.profit} strong><Money v={m?.profit} strong /></Line>
            <Line label={D.margin}>{m?.margin === null || m?.margin === undefined ? <Amt v={null} /> : <span className="font-mono text-sm tabular-nums">{m.margin}%</span>}</Line>
            <Line label={D.budgetIncome}><Amt v={m?.budgetIncome} /></Line>
            <Line label={D.budgetCost}><Amt v={m?.budgetCost} /></Line>
            <Line label={D.vsBudgetIncome}><Money v={m?.incomeVariance} /></Line>
            <Line label={D.vsBudgetCost}><Money v={m?.costVariance} /></Line>
          </div>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">{D.officeNote}{m && dec(m.otherCost).gt(0) ? ` ${D.officeTagged} ` : " "}
            {m && dec(m.otherCost).gt(0) ? <Money v={m.otherCost} /> : null}</p>
        </Section>

        <Section title={D.visitors}>
          <div className="p-4">
            <div className="flex items-end justify-between gap-2">
              <Big label={D.registered} value={v?.registered} />
              <Big label={D.came} value={v?.admitted} strong />
              <Big label={D.toCome} value={v?.notArrived} />
            </div>
            {v?.turnout !== null && v !== undefined && (
              <p className="mt-3 text-xs text-muted-foreground">{D.turnout} <span className="font-mono font-semibold text-foreground">{v?.turnout}%</span></p>
            )}
            {v?.byGate?.length > 0 && (
              <div className="mt-3 space-y-1 border-t pt-2">
                {v.byGate.map((g: any) => (
                  <div key={g.gate} className="flex justify-between text-xs">
                    <span className="text-muted-foreground">{g.gate}</span>
                    <span className="font-mono tabular-nums">{g.admitted}</span>
                  </div>
                ))}
              </div>
            )}
            <Link href={`/${company}/accounts/visitors`} className="mt-3 block text-xs font-semibold text-primary hover:underline">{D.openGate}</Link>
          </div>
        </Section>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Section title={D.floor} right={<Link href={`/${company}/accounts/booths`} className="text-xs font-semibold text-primary hover:underline">{D.openFloor}</Link>}>
          <div className="p-4">
            <div className="flex items-end justify-between gap-2">
              <Big label={D.stands} value={b?.booths} />
              <Big label={D.open} value={b?.available} />
              <Big label={D.held} value={b?.held} />
              <Big label={D.sold} value={b?.soldBooths} strong />
            </div>
            <div className="mt-3 space-y-1 border-t pt-2">
              <Line label={D.soldValue}><Money v={b?.sold} strong /></Line>
              <Line label={D.heldValue}><Amt v={b?.heldValue} /></Line>
            </div>
          </div>
        </Section>

        <Section title={D.billing}>
          <div className="p-4">
            <Line label={D.invoices}><span className="font-mono text-sm tabular-nums">{bill?.invoices ?? 0}</span></Line>
            <Line label={D.invoiced}><Money v={bill?.invoiced} /></Line>
            <Line label={D.collected}><Money v={bill?.collected} strong /></Line>
            {bill && dec(bill.credited).gt(0) && <Line label={D.credited}><Amt v={bill.credited} /></Line>}
            <div className="border-t pt-1"><Line label={D.outstanding} strong><Money v={bill?.outstanding} strong /></Line></div>
            {bill?.mixed?.length > 0 && (
              <p className="mt-2 text-xs text-muted-foreground" data-testid="text-mixed-invoices">
                {D.mixedNote} {bill.mixed.map((x: any) => x.number ?? "—").join(", ")}
              </p>
            )}
          </div>
        </Section>
      </div>
    </div>
  );
}

function Line({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b py-1.5 last:border-0">
      <span className={`text-xs ${strong ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{label}</span>
      {children}
    </div>
  );
}
function Big({ label, value, strong }: { label: string; value: unknown; strong?: boolean }) {
  return (
    <span className="text-center">
      <span className={`block font-mono text-2xl tabular-nums leading-none ${strong ? "font-bold text-primary" : "font-semibold"}`}>{String(value ?? "—")}</span>
      <span className="mt-1 block text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{label}</span>
    </span>
  );
}
