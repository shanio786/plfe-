import {before, after, test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {db} from "../lib/db";
import {config} from "../lib/config";
import {permissionCodes} from "../lib/role-templates";
import {provisionCompany} from "../modules/core/service";
import {saveAccountRecord} from "../modules/accounts/service";
import {websiteIntake} from "../modules/accounts/intake";
import {visitorRequest} from "../modules/accounts/visitors";
import {accountingToday} from "../modules/accounts/time";
import type {Actor} from "../modules/core/model";

const KEY = `intake-${randomUUID()}`;
const suffix = randomUUID().slice(0, 8).toUpperCase();
const day = accountingToday().toISOString().slice(0, 10);
let owner: Actor, expo: any, other: any, lahore: any, theirs: any;

const register = (body: Record<string, unknown>, key: string | null = KEY) =>
  websiteIntake(key, body) as Promise<any>;

before(async () => {
  assert.ok(new URL(config.databaseUrl || "").pathname.endsWith("_test"),
    "Intake tests only run against a disposable _test database");
  (config as any).websiteIntakeKey = KEY;
  owner = await db.user.create({data: {name: "Intake Owner", email: `intake-${suffix.toLowerCase()}@test.invalid`,
    passwordHash: "no-login-test-identity", isOwner: true, mustChangePassword: false}});
  await db.permission.createMany({data: permissionCodes.map(code => ({code, description: code})), skipDuplicates: true});
  expo = await db.$transaction(tx => provisionCompany(tx, owner, {code: `IN-${suffix}`, name: "TEST intake company",
    legalName: "TEST intake company", businessType: "EVENTS"}), {timeout: 60000});
  other = await db.$transaction(tx => provisionCompany(tx, owner, {code: `IN2-${suffix}`, name: "TEST other intake company",
    legalName: "TEST other intake company", businessType: "EVENTS"}), {timeout: 60000});
  lahore = await saveAccountRecord(owner, expo.code, "events", {code: `LHE-${suffix}`, name: "TEST Lahore expo",
    city: "Lahore", startDate: day, endDate: day, status: "OPEN"});
  theirs = await saveAccountRecord(owner, other.code, "events", {code: `OTH-${suffix}`, name: "TEST other expo",
    startDate: day, endDate: day});
}, {timeout: 120000});
after(async () => db.$disconnect());

test("A registration from the website lands in the register the gate reads", async () => {
  const result = await register({company: expo.code, event: lahore.code,
    name: "TEST Website Visitor", phone: "0300 111 2222", email: "visitor@test.invalid",
    city: "Lahore", answers: {"Most Interested Product": "Sofa"}});
  assert.match(result.ticket, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(result.alreadyRegistered, false);

  const stored = await db.visitor.findFirstOrThrow({where: {companyId: expo.id, eventId: lahore.id}});
  assert.equal(stored.ticket, result.ticket);
  assert.equal(stored.phone, "+923001112222", "the number is stored the one way the gate searches");
  assert.equal(stored.source, "WEB");
  assert.deepEqual(stored.answers, {"Most Interested Product": "Sofa"});

  // The person who registered at home is found at the door by that ticket.
  const found: any = await visitorRequest(owner, expo.code, {operation: "find", eventId: lahore.id, search: result.ticket});
  assert.equal(found.id, stored.id);
});

test("The same number written differently is the same visitor and the same ticket", async () => {
  const first = await register({company: expo.code, event: lahore.code, name: "TEST Repeat", phone: "03004445555"});
  const again = await register({company: expo.code, event: lahore.code, name: "TEST Repeat typed again", phone: "+92 300-444-5555"});
  assert.equal(again.ticket, first.ticket);
  assert.equal(again.alreadyRegistered, true);
  assert.equal(await db.visitor.count({where: {companyId: expo.id, eventId: lahore.id, phone: "+923004445555"}}), 1);
});

test("Without the right key the intake is not there at all", async () => {
  const body = {company: expo.code, event: lahore.code, name: "TEST Refused", phone: "03009998888"};
  for (const key of [null, "", "wrong-key", `${KEY}x`]) {
    await assert.rejects(register(body, key), (e: any) => e.status === 404 && /not found/i.test(e.message));
  }
  (config as any).websiteIntakeKey = null;
  await assert.rejects(register(body), (e: any) => e.status === 404, "unset key means no door");
  (config as any).websiteIntakeKey = KEY;
  assert.equal(await db.visitor.count({where: {phone: "+923009998888"}}), 0, "nothing was written");
});

test("The key cannot reach an expo of another company, or an expo that is not there", async () => {
  await assert.rejects(register({company: expo.code, event: theirs.code,
    name: "TEST Crossed", phone: "03007776666"}), /expo not found in this company/i);
  await assert.rejects(register({company: `NOPE-${suffix}`, event: lahore.code,
    name: "TEST Crossed", phone: "03007776666"}), /company not found/i);
  assert.equal(await db.visitor.count({where: {phone: "+923007776666"}}), 0);
});

test("A cancelled expo takes no more registrations", async () => {
  const dropped: any = await saveAccountRecord(owner, expo.code, "events", {code: `CAN-${suffix}`,
    name: "TEST cancelled expo", startDate: day, endDate: day});
  await saveAccountRecord(owner, expo.code, "events", {id: dropped.id, code: dropped.code,
    name: dropped.name, startDate: day, endDate: day, status: "CANCELLED"});
  await assert.rejects(register({company: expo.code, event: dropped.code,
    name: "TEST Too late", phone: "03006665555"}), /cancelled/i);
});

test("Rubbish is refused before anything is written", async () => {
  for (const body of [
    {company: expo.code, event: lahore.code, name: "A", phone: "03001230000"},
    {company: expo.code, event: lahore.code, name: "TEST No phone", phone: ""},
    {company: expo.code, event: lahore.code, name: "TEST Bad email", phone: "03001230000", email: "not-an-email"},
    {event: lahore.code, name: "TEST No company", phone: "03001230000"},
  ]) {
    await assert.rejects(register(body as any));
  }
  assert.equal(await db.visitor.count({where: {phone: "+923001230000"}}), 0);
});

test("The website's registrations are signed by an identity that cannot sign in", async () => {
  const actor = await db.user.findFirstOrThrow({where: {email: "website-intake@plfe.invalid"}});
  assert.equal(actor.active, false, "an inactive user is refused at login");
  assert.equal(actor.isOwner, false);
  assert.equal(await db.userCompanyRole.count({where: {userId: actor.id}}), 0, "it holds no role anywhere");
  assert.ok(await db.auditLog.findFirst({where: {userId: actor.id, tableName: "visitors", action: "CREATE"}}),
    "and every registration it made is in the audit trail");
});
