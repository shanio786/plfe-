import {before, after, test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {db} from "../lib/db";
import {config} from "../lib/config";
import {permissionCodes} from "../lib/role-templates";
import {provisionCompany} from "../modules/core/service";
import {saveAccountRecord} from "../modules/accounts/service";
import {visitorRequest, visitorView} from "../modules/accounts/visitors";
import {normalisePhone} from "../lib/phone";
import {accountingToday} from "../modules/accounts/time";
import type {Actor} from "../modules/core/model";

let owner: Actor, expo: any, lahore: any, karachi: any, gate: any;
const suffix = randomUUID().slice(0, 8).toUpperCase();
const day = accountingToday().toISOString().slice(0, 10);

const visitor = (data: Record<string, unknown>) => visitorRequest(owner, expo.code, data) as Promise<any>;
const register = (name: string, phone: string, eventId = lahore.id, extra: Record<string, unknown> = {}) =>
  visitor({operation: "register", eventId, name, phone, source: "WEB", ...extra});

before(async () => {
  assert.ok(new URL(config.databaseUrl || "").pathname.endsWith("_test"),
    "Visitor tests only run against a disposable _test database");
  owner = await db.user.create({data: {name: "Visitors Owner", email: `vs-owner-${suffix.toLowerCase()}@test.invalid`,
    passwordHash: "no-login-test-identity", isOwner: true, mustChangePassword: false}});
  await db.permission.createMany({data: permissionCodes.map(code => ({code, description: code})), skipDuplicates: true});
  expo = await db.$transaction(tx => provisionCompany(tx, owner, {code: `VS-${suffix}`, name: "TEST visitor expo company",
    legalName: "TEST visitor expo company", businessType: "EVENTS"}), {timeout: 60000});
  lahore = await saveAccountRecord(owner, expo.code, "events", {code: `LHE-${suffix}`, name: "TEST Lahore expo",
    city: "Lahore", startDate: day, endDate: day, status: "OPEN"});
  karachi = await saveAccountRecord(owner, expo.code, "events", {code: `KHI-${suffix}`, name: "TEST Karachi expo",
    city: "Karachi", startDate: day, endDate: day, status: "PLANNED"});
  gate = await saveAccountRecord(owner, expo.code, "outlets", {code: "GATE1", name: "TEST main gate", type: "GATE"});
}, {timeout: 120000});
after(async () => db.$disconnect());

test("A phone number written three ways is one number", () => {
  for (const written of ["03001234567", "+92 300 1234567", "0092-300-1234567", "3001234567"])
    assert.equal(normalisePhone(written), "+923001234567", written);
  assert.equal(normalisePhone("+447700900123"), "+447700900123", "a number from abroad keeps its own code");
  assert.throws(() => normalisePhone(""), /Enter a phone number/i);
  // Too short, and not a local form: say how to write it instead.
  assert.throws(() => normalisePhone("12345"), /Write the number as 03001234567/);
  assert.throws(() => normalisePhone("03111234567890"), /Write the number as 03001234567/);
  // Carries +92 but is not a mobile: name the thing that is wrong.
  assert.throws(() => normalisePhone("+92423456789"), /Pakistani mobile number looks like/);
  assert.throws(() => normalisePhone("+1234567"), /not a usable phone number/);
});

test("Registering issues a ticket and stores the number in one form", async () => {
  const v = await register("TEST Ayesha Khan", "0300 1234567", lahore.id, {city: "Lahore", email: "a@test.invalid"});
  assert.match(v.ticket, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(v.phone, "+923001234567");
  assert.equal(v.alreadyRegistered, false);
  assert.equal(v.checkedInAt, null, "registering is not arriving");
  assert.ok(!/[IOSZ]/.test(v.ticket.replace("-", "")), "the ticket avoids letters misread at a gate");
});

test("Registering again returns the same ticket, however the number is written", async () => {
  const again = await register("TEST Ayesha Khan again", "+923001234567");
  assert.equal(again.alreadyRegistered, true, "the same person is not registered twice");
  assert.equal(again.name, "TEST Ayesha Khan", "the first registration stands");
  const count = await db.visitor.count({where: {companyId: expo.id, eventId: lahore.id, phone: "+923001234567"}});
  assert.equal(count, 1);
});

test("The same person can register for a different expo", async () => {
  const other = await register("TEST Ayesha Khan", "03001234567", karachi.id);
  assert.equal(other.alreadyRegistered, false);
  assert.notEqual(other.ticket, (await db.visitor.findFirstOrThrow({
    where: {companyId: expo.id, eventId: lahore.id, phone: "+923001234567"}})).ticket);
});

test("Somebody at the gate is found by ticket, by number, or by name", async () => {
  const v = await db.visitor.findFirstOrThrow({where: {companyId: expo.id, eventId: lahore.id, phone: "+923001234567"}});
  const bare = v.ticket.replace("-", "").toLowerCase();
  for (const search of [v.ticket, bare, "0300 1234567", "+923001234567", "Ayesha"]) {
    const found: any = await visitor({operation: "find", eventId: lahore.id, search});
    assert.equal(found.id, v.id, `found by ${search}`);
  }
  await assert.rejects(visitor({operation: "find", eventId: lahore.id, search: "ZZZZ-ZZZZ"}),
    /Nobody registered/i);
  await assert.rejects(visitor({operation: "find", eventId: lahore.id, search: "x"}),
    /three characters/i);
});

test("Admitting is recorded once; a second scan reports the first", async () => {
  const v = await db.visitor.findFirstOrThrow({where: {companyId: expo.id, eventId: lahore.id, phone: "+923001234567"}});
  const first: any = await visitor({operation: "check-in", eventId: lahore.id, search: v.ticket, outletId: gate.id});
  assert.equal(first.admitted, true);
  assert.ok(first.checkedInAt);
  assert.equal(first.checkedInBy, owner.id);
  assert.match(first.message, /admitted/i);

  const second: any = await visitor({operation: "check-in", eventId: lahore.id, search: v.ticket, outletId: gate.id});
  assert.equal(second.admitted, false);
  assert.equal(second.alreadyIn, true);
  assert.match(second.message, /already admitted/i);
  assert.equal(+second.checkedInAt, +first.checkedInAt, "the first arrival time stands");
});

test("A ticket for another expo is refused at this gate", async () => {
  const theirs = await db.visitor.findFirstOrThrow({where: {companyId: expo.id, eventId: karachi.id}});
  await assert.rejects(visitor({operation: "check-in", eventId: lahore.id, search: theirs.ticket}),
    /is for TEST Karachi expo/);
  assert.equal((await db.visitor.findFirstOrThrow({where: {id: theirs.id}})).checkedInAt, null);
});

test("A visitor record is never deleted and never changes ticket or expo", async () => {
  const v = await db.visitor.findFirstOrThrow({where: {companyId: expo.id, eventId: lahore.id}});
  await assert.rejects(db.visitor.delete({where: {id: v.id}}));
  await assert.rejects(db.visitor.update({where: {id: v.id}, data: {ticket: "AAAA-BBBB"}}));
  await assert.rejects(db.visitor.update({where: {id: v.id}, data: {eventId: karachi.id}}));
  await assert.rejects(db.visitor.update({where: {id: v.id}, data: {checkedInAt: new Date()}}),
    "an arrival time cannot be rewritten");
});

test("The day's figures: registered, admitted, still to come, and by gate", async () => {
  await register("TEST Bilal Ahmed", "03211111111", lahore.id);
  await register("TEST Sana Tariq", "03222222222", lahore.id);
  const sana = await db.visitor.findFirstOrThrow({where: {companyId: expo.id, phone: "+923222222222"}});
  await visitor({operation: "check-in", eventId: lahore.id, visitorId: sana.id, outletId: gate.id});

  const view: any = await visitorView(owner, expo.code, {eventId: lahore.id});
  assert.equal(view.summary.registered, 3);
  assert.equal(view.summary.admitted, 2);
  assert.equal(view.summary.notArrived, 1);
  assert.equal(view.summary.turnout, 66.7);
  assert.deepEqual(view.summary.byGate, [{gate: "TEST main gate", admitted: 2}]);
  assert.equal(view.rows.length, 3);
  assert.ok(view.rows.every((r: any) => /^0\d{3} \d{7}$/.test(r.phone)), "numbers are shown the way they are dialled");

  const waiting: any = await visitorView(owner, expo.code, {eventId: lahore.id, state: "out"});
  assert.equal(waiting.rows.length, 1);
  assert.equal(waiting.rows[0].name, "TEST Bilal Ahmed");
});

test("A bad number is refused before anybody is registered", async () => {
  await assert.rejects(register("TEST Bad Number", "99"), /phone number|at least/i);
  assert.equal(await db.visitor.count({where: {companyId: expo.id, name: "TEST Bad Number"}}), 0);
});
