import {Prisma} from "@prisma/client";
import {db} from "@/lib/db";
import {AppError} from "@/lib/errors";
import {companyScope} from "@/lib/permissions";
import type {Actor} from "@/modules/core/model";
import {type Tx} from "./model";
import {zero} from "./balances";
import {eventProfit} from "./events";
import {floorPlan} from "./booths";
import {visitorSummary} from "./visitors";

/** One expo on one screen: what was sold, what was earned, what was spent, what
 * has actually been collected, and how many people came. Every figure is read
 * from the same records the accountant works with, so nothing here can quietly
 * disagree with the books. */

/** An expo's money is in the invoices whose lines carry its tag. A booth
 * invoice belongs to one expo, which is the normal case and the one that can be
 * reported exactly. An invoice that mixes two expos cannot have its receipts
 * split without guessing, so it is counted for what it billed and named, rather
 * than being folded into a collection figure that would be made up. */
async function billing(tx: Tx, companyId: string, eventId: string) {
  const tagged = await tx.invoiceLine.findMany({
    where: {companyId, eventId, deletedAt: null, invoice: {companyId, status: "POSTED", deletedAt: null}},
    select: {invoiceId: true, total: true},
  });
  const ids = [...new Set(tagged.map(l => l.invoiceId))];
  if (!ids.length) {
    return {invoices: 0, invoiced: "0.0000", collected: "0.0000", outstanding: "0.0000",
      credited: "0.0000", mixed: []};
  }
  const invoices = await tx.invoice.findMany({
    where: {companyId, id: {in: ids}},
    include: {lines: {where: {companyId, deletedAt: null}, select: {eventId: true, total: true}}},
  });

  let invoiced = zero(), collected = zero(), credited = zero();
  const mixed: {number: string | null; billed: string}[] = [];
  for (const invoice of invoices) {
    const mine = invoice.lines.filter(l => l.eventId === eventId).reduce((t, l) => t.add(l.total), zero());
    invoiced = invoiced.add(mine);
    const whollyThisExpo = invoice.lines.every(l => l.total.isZero() || l.eventId === eventId);
    if (!whollyThisExpo) { mixed.push({number: invoice.number, billed: mine.toFixed(4)}); continue; }

    const paid = await tx.paymentAllocation.aggregate({
      where: {companyId, invoiceId: invoice.id, deletedAt: null,
        payment: {companyId, status: "POSTED", deletedAt: null}},
      _sum: {amount: true},
    });
    collected = collected.add(paid._sum.amount ?? zero());
    const notes = await tx.invoice.aggregate({
      where: {companyId, originalId: invoice.id, kind: "CREDIT_NOTE", status: "POSTED", deletedAt: null},
      _sum: {total: true, withholdingTotal: true},
    });
    credited = credited.add((notes._sum.total ?? zero()).sub(notes._sum.withholdingTotal ?? zero()));
  }
  // What is still to come in is only meaningful for the invoices whose receipts
  // can be attributed, so the mixed ones are left out of it and listed instead.
  const attributable = invoiced.sub(mixed.reduce((t, m) => t.add(new Prisma.Decimal(m.billed)), zero()));
  return {
    invoices: invoices.length,
    invoiced: invoiced.toFixed(4),
    collected: collected.toFixed(4),
    credited: credited.toFixed(4),
    outstanding: attributable.sub(collected).sub(credited).toFixed(4),
    mixed,
  };
}

export async function eventDashboard(tx: Tx, companyId: string, eventId: string) {
  const event = await tx.event.findFirst({where: {id: eventId, companyId, deletedAt: null}});
  if (!event) throw new AppError(404, "Event not found in this company");
  const [profit, floor, visitors, money] = await Promise.all([
    eventProfit(tx, companyId, {eventId}),
    floorPlan(tx, companyId, eventId),
    visitorSummary(tx, companyId, eventId),
    billing(tx, companyId, eventId),
  ]);
  return {
    event: {
      id: event.id, code: event.code, name: event.name, city: event.city, venue: event.venue,
      status: event.status, edition: event.edition,
      startDate: event.startDate.toISOString().slice(0, 10),
      endDate: event.endDate.toISOString().slice(0, 10),
    },
    money: profit.rows[0] ?? null,
    booths: floor.summary,
    billing: money,
    visitors,
  };
}

export async function eventDashboardView(actor: Actor, companyCode: string, params: Record<string, string> = {}) {
  return db.$transaction(async tx => {
    const company = await companyScope(tx, actor, companyCode, "accounts.report.read");
    const events = await tx.event.findMany({
      where: {companyId: company.id, deletedAt: null, status: {not: "CANCELLED"}},
      select: {id: true, code: true, name: true, startDate: true}, orderBy: {startDate: "desc"},
    });
    const eventId = params.eventId || events[0]?.id;
    if (!eventId) return {events, eventId: null, dashboard: null};
    return {events, eventId, dashboard: await eventDashboard(tx, company.id, eventId)};
  }, {timeout: 30000});
}
