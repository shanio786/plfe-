import {randomInt, randomUUID} from "node:crypto";
import {db} from "@/lib/db";
import {audit} from "@/lib/audit";
import {AppError} from "@/lib/errors";
import {companyScope} from "@/lib/permissions";
import {displayPhone, normalisePhone} from "@/lib/phone";
import type {Actor} from "@/modules/core/model";
import {visitorSchema} from "./schema";
import {authorize, meta, type Tx} from "./model";

/** Expo visitors: who registered, and who actually came through the gate.
 *
 * Two things decide the design. A gate queue moves in seconds, so finding
 * somebody must work from a scanned ticket, a typed ticket, or a phone number
 * half-remembered at the door. And an arrival is a fact about a person at a
 * time: it is recorded once and never quietly overwritten, so the visitor count
 * at the end of the day is something the owner can rely on. */

// No I, O, S or Z: at a gate somebody reads these aloud from a phone screen.
const ALPHABET = "ABCDEFGHJKLMNPQRTUVWXY0123456789";
const block = (n: number) => Array.from({length: n}, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

async function freshTicket(tx: Tx, companyId: string) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const ticket = `${block(4)}-${block(4)}`;
    if (!await tx.visitor.findFirst({where: {companyId, ticket}})) return ticket;
  }
  throw new AppError(500, "Could not allocate a ticket number; try again");
}

async function openEvent(tx: Tx, companyId: string, eventId: string) {
  const event = await tx.event.findFirst({where: {id: eventId, companyId, deletedAt: null}});
  if (!event) throw new AppError(404, "Event not found in this company");
  if (event.status === "CANCELLED") throw new AppError(409, "This expo is cancelled");
  return event;
}

/** Registering twice is the normal case, not an error: somebody fills the form
 * again because they lost the message. They get the same ticket back. */
export async function registerVisitor(tx: Tx, actor: Actor, companyId: string, raw: any) {
  await authorize(tx, actor, companyId, "accounts.visitor.create");
  return recordRegistration(tx, actor, companyId, raw);
}

/** The registration itself, with no permission check of its own. The screen
 * reaches it through registerVisitor, which checks the signed-in user. The
 * website reaches it through the intake, which is authorised by its own key and
 * can do nothing else. Both arrive here so that a ticket, a repeat registration
 * and the audit record can only ever be made one way. */
export async function recordRegistration(tx: Tx, actor: Actor, companyId: string, raw: any) {
  const data = visitorSchema.parse(raw);
  const event = await openEvent(tx, companyId, data.eventId);
  const phone = normalisePhone(data.phone);
  const existing = await tx.visitor.findFirst({where: {companyId, eventId: event.id, phone}});
  if (existing) return {...existing, alreadyRegistered: true};
  const ticket = await freshTicket(tx, companyId);
  const created = await tx.visitor.create({data: {
    id: randomUUID(), companyId, eventId: event.id, ticket,
    name: data.name, phone, email: data.email, city: data.city,
    answers: data.answers ?? undefined, source: data.source, notes: data.notes, ...meta(actor),
  }});
  await audit(tx, actor, companyId, "CREATE", "visitors", created.id, null, created);
  return {...created, alreadyRegistered: false};
}

/** Finds the person at the door: a scanned ticket, a typed ticket, or a phone
 * number. The ticket is matched without caring about case or the hyphen,
 * because somebody will type it by hand. */
export async function findVisitor(tx: Tx, companyId: string, eventId: string, search: string) {
  const text = String(search ?? "").trim();
  if (text.length < 3) throw new AppError(400, "Scan the ticket, or type at least three characters");
  const bare = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const ticket = bare.length === 8 ? `${bare.slice(0, 4)}-${bare.slice(4)}` : null;
  if (ticket) {
    const byTicket = await tx.visitor.findFirst({where: {companyId, ticket},
      include: {event: {select: {id: true, name: true}}, checkedInOutlet: {select: {name: true}}}});
    if (byTicket) return byTicket;
  }
  let phone: string | null = null;
  try { phone = normalisePhone(text); } catch { phone = null; }
  const where = phone
    ? {companyId, eventId, phone}
    : {companyId, eventId, name: {contains: text, mode: "insensitive" as const}};
  const matches = await tx.visitor.findMany({where, take: 6,
    include: {event: {select: {id: true, name: true}}, checkedInOutlet: {select: {name: true}}},
    orderBy: {registeredAt: "desc"}});
  if (!matches.length) throw new AppError(404, "Nobody registered with that ticket, number or name");
  if (matches.length > 1) {
    throw new AppError(409, `${matches.length} people match that. ${matches.map(m => `${m.name} (${displayPhone(m.phone)})`).join(", ")}`);
  }
  return matches[0];
}

/** Admitting somebody is a fact recorded once. A second scan is not an error
 * the gate staff should argue with: it says when the first one happened. */
export async function checkInVisitor(tx: Tx, actor: Actor, companyId: string, raw: any) {
  await authorize(tx, actor, companyId, "accounts.visitor.checkin");
  const eventId = String(raw?.eventId ?? "");
  await openEvent(tx, companyId, eventId);
  const outletId = raw?.outletId ? String(raw.outletId) : null;
  if (outletId && !await tx.outlet.findFirst({where: {id: outletId, companyId, active: true, deletedAt: null}}))
    throw new AppError(400, "Select an active gate of this company");

  const visitor = raw?.visitorId
    ? await tx.visitor.findFirst({where: {id: String(raw.visitorId), companyId},
        include: {event: {select: {id: true, name: true}}, checkedInOutlet: {select: {name: true}}}})
    : await findVisitor(tx, companyId, eventId, String(raw?.search ?? ""));
  if (!visitor) throw new AppError(404, "Visitor not found in this company");
  if (visitor.eventId !== eventId)
    throw new AppError(409, `That ticket is for ${visitor.event.name}, not this expo`);

  if (visitor.checkedInAt) {
    return {...visitor, admitted: false, alreadyIn: true,
      message: `${visitor.name} was already admitted at ${visitor.checkedInAt.toISOString()}${visitor.checkedInOutlet ? ` (${visitor.checkedInOutlet.name})` : ""}`};
  }
  const after = await tx.visitor.update({where: {id: visitor.id},
    data: {checkedInAt: new Date(), checkedInBy: actor.id, checkedInOutletId: outletId, updatedBy: actor.id},
    include: {event: {select: {id: true, name: true}}, checkedInOutlet: {select: {name: true}}}});
  await audit(tx, actor, companyId, "UPDATE", "visitors", visitor.id, visitor, after);
  return {...after, admitted: true, alreadyIn: false, message: `${after.name} admitted`};
}

/** What the organiser watches on the day: registered, in, still to come. */
export async function visitorSummary(tx: Tx, companyId: string, eventId: string) {
  const [registered, insideRows, gateRows] = await Promise.all([
    tx.visitor.count({where: {companyId, eventId}}),
    tx.visitor.count({where: {companyId, eventId, checkedInAt: {not: null}}}),
    tx.visitor.groupBy({by: ["checkedInOutletId"], where: {companyId, eventId, checkedInAt: {not: null}},
      _count: {_all: true}}),
  ]);
  const outlets = await tx.outlet.findMany({where: {companyId, deletedAt: null}, select: {id: true, name: true}});
  const byGate = gateRows.map(r => ({
    gate: outlets.find(o => o.id === r.checkedInOutletId)?.name ?? "Not recorded",
    admitted: r._count._all,
  })).sort((a, b) => b.admitted - a.admitted);
  return {registered, admitted: insideRows, notArrived: registered - insideRows,
    turnout: registered ? Math.round((insideRows / registered) * 1000) / 10 : null, byGate};
}

/* ---------------------------------------------------------------- entry points */

export async function visitorRequest(actor: Actor, companyCode: string, input: any) {
  const operation = String(input?.operation ?? "register");
  const permission = operation === "check-in" ? "accounts.visitor.checkin" : "accounts.visitor.create";
  return db.$transaction(async tx => {
    const company = await companyScope(tx, actor, companyCode, permission);
    if (operation === "check-in") return checkInVisitor(tx, actor, company.id, input);
    if (operation === "find") {
      await authorize(tx, actor, company.id, "accounts.visitor.read");
      return findVisitor(tx, company.id, String(input?.eventId ?? ""), String(input?.search ?? ""));
    }
    return registerVisitor(tx, actor, company.id, input);
  }, {timeout: 30000});
}

export async function visitorView(actor: Actor, companyCode: string, params: Record<string, string> = {}) {
  return db.$transaction(async tx => {
    const company = await companyScope(tx, actor, companyCode, "accounts.visitor.read");
    const events = await tx.event.findMany({where: {companyId: company.id, deletedAt: null, status: {not: "CANCELLED"}},
      select: {id: true, code: true, name: true, startDate: true}, orderBy: {startDate: "desc"}});
    const eventId = params.eventId || events[0]?.id;
    if (!eventId) return {events, eventId: null, gates: [], rows: [], total: 0, summary: null};
    const gates = await tx.outlet.findMany({where: {companyId: company.id, active: true, deletedAt: null},
      select: {id: true, name: true, type: true}, orderBy: {name: "asc"}});
    const state = params.state;
    const rows = await tx.visitor.findMany({
      where: {companyId: company.id, eventId,
        ...(state === "in" ? {checkedInAt: {not: null}} : state === "out" ? {checkedInAt: null} : {}),
        ...(params.q ? {OR: [
          {name: {contains: params.q, mode: "insensitive"}},
          {phone: {contains: params.q.replace(/[^\d+]/g, "")}},
          {ticket: {contains: params.q.toUpperCase()}},
        ]} : {})},
      include: {checkedInOutlet: {select: {name: true}}},
      orderBy: [{checkedInAt: "desc"}, {registeredAt: "desc"}], take: 200});
    return {events, eventId, gates,
      summary: await visitorSummary(tx, company.id, eventId),
      total: rows.length,
      rows: rows.map(v => ({id: v.id, ticket: v.ticket, name: v.name, phone: displayPhone(v.phone),
        email: v.email, city: v.city, source: v.source,
        registeredAt: v.registeredAt.toISOString(),
        checkedInAt: v.checkedInAt ? v.checkedInAt.toISOString() : null,
        gate: v.checkedInOutlet?.name ?? null,
        answers: v.answers ?? null}))};
  }, {timeout: 30000});
}
