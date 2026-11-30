import {before, after, test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {db} from "../lib/db";
import {config} from "../lib/config";
import {permissionCodes} from "../lib/role-templates";
import {provisionCompany} from "../modules/core/service";
import {saveAccountRecord} from "../modules/accounts/service";
import {boothRequest} from "../modules/accounts/booths";
import {visitorRequest} from "../modules/accounts/visitors";
import {eventDashboardView} from "../modules/accounts/event-dashboard";
import {saveOpening} from "../modules/accounts/opening";
import {openingOverview} from "../modules/accounts/opening-state";
import {accountingToday} from "../modules/accounts/time";
import type {Actor} from "../modules/core/model";
import {setupTestTax, testTaxEvidence} from "./helpers/test-tax";

let owner: Actor, expo: any, lahore: any, karachi: any, exhibitor: any, income: string, bank: string;
const suffix = randomUUID().slice(0, 8).toUpperCase();
const day = accountingToday().toISOString().slice(0, 10);

const booking = (data: Record<string, unknown>) => boothRequest(owner, expo.code, "bookings", data) as Promise<any>;
const booth = (data: Record<string, unknown>) => boothRequest(owner, expo.code, "booths", data) as Promise<any>;
const account = async (code: string) =>
  (await db.account.findFirstOrThrow({where: {companyId: expo.id, code, deletedAt: null}})).id;
const dashboard = async (eventId: string) =>
  (await eventDashboardView(owner, expo.code, {eventId})).dashboard as any;

before(async () => {
  assert.ok(new URL(config.databaseUrl || "").pathname.endsWith("_test"),
    "Dashboard tests only run against a disposable _test database");
  owner = await db.user.create({data: {name: "Dash Owner", email: `dash-${suffix.toLowerCase()}@test.invalid`,
    passwordHash: "no-login-test-identity", isOwner: true, mustChangePassword: false}});
  await db.permission.createMany({data: permissionCodes.map(code => ({code, description: code})), skipDuplicates: true});
  expo = await db.$transaction(tx => provisionCompany(tx, owner, {code: `DS-${suffix}`, name: "TEST dashboard expo company",
    legalName: "TEST dashboard expo company", businessType: "EVENTS"}), {timeout: 60000});
  await setupTestTax(owner, expo.code, false);
  const state: any = await openingOverview(owner, expo.code);
  await saveOpening(owner, expo.code, {operation: "configure",
    goLiveDate: new Date(state.company.goLiveDate).toISOString().slice(0, 10)});
  lahore = await saveAccountRecord(owner, expo.code, "events", {code: `LHE-${suffix}`, name: "TEST Lahore expo",
    city: "Lahore", startDate: day, endDate: day, status: "OPEN",
    budgetIncome: "500000.0000", budgetCost: "200000.0000"});
  karachi = await saveAccountRecord(owner, expo.code, "events", {code: `KHI-${suffix}`, name: "TEST Karachi expo",
    city: "Karachi", startDate: day, endDate: day, status: "OPEN"});
  exhibitor = await saveAccountRecord(owner, expo.code, "parties", {code: `EXH-${suffix}`, name: "TEST exhibitor",
    isCustomer: false, isExhibitor: true, ...testTaxEvidence});
  income = await account("4100");
  bank = await account("1201");
}, {timeout: 120000});
after(async () => db.$disconnect());

test("An empty expo reports zeroes, not nothing", async () => {
  const d = await dashboard(karachi.id);
  assert.equal(d.event.code, `KHI-${suffix}`);
  assert.equal(d.money.income, "0.0000");
  assert.equal(d.money.margin, null, "a margin on no income is nothing to report");
  assert.equal(d.booths.booths, 0);
  assert.equal(d.billing.invoices, 0);
  assert.equal(d.billing.outstanding, "0.0000");
  assert.equal(d.visitors.registered, 0);
  assert.equal(d.visitors.turnout, null);
});

test("A sold stand, part paid, reads the same as the books do", async () => {
  const stand = await booth({eventId: lahore.id, number: "A-01", hall: "Hall 1", rate: "400000.0000"});
  const held = await booking({eventId: lahore.id, boothId: stand.id, partyId: exhibitor.id});
  const invoiced: any = await booking({id: held.id, operation: "invoice", accountId: income, date: day, dueDate: day});
  await saveAccountRecord(owner, expo.code, "invoices", {id: invoiced.invoiceId, operation: "post"});

  const receipt: any = await saveAccountRecord(owner, expo.code, "payments", {
    direction: "RECEIPT", method: "BANK", partyId: exhibitor.id, date: day,
    settlementAccountId: bank, amount: "150000.0000",
    allocations: [{invoiceId: invoiced.invoiceId, amount: "150000.0000"}]});
  await saveAccountRecord(owner, expo.code, "payments", {id: receipt.id, operation: "post"});

  const d = await dashboard(lahore.id);
  assert.equal(d.billing.invoices, 1);
  assert.equal(d.billing.invoiced, "400000.0000");
  assert.equal(d.billing.collected, "150000.0000");
  assert.equal(d.billing.outstanding, "250000.0000", "what is still to come in");
  assert.deepEqual(d.billing.mixed, []);
  assert.equal(d.money.income, "400000.0000", "the ledger and the billing agree");
  assert.equal(d.booths.soldBooths, 1);
  assert.equal(d.booths.sold, "400000.0000");
  assert.equal(d.money.incomeVariance, "-100000.0000", "a hundred thousand under the budgeted income");
});

test("An invoice that carries two expos is named, not quietly split", async () => {
  const mixed: any = await saveAccountRecord(owner, expo.code, "invoices", {
    kind: "INVOICE", partyId: exhibitor.id, date: day, dueDate: day,
    narration: "TEST one invoice, two expos",
    lines: [
      {accountId: income, description: "TEST Lahore share", qty: "1", rate: "60000", eventId: lahore.id},
      {accountId: income, description: "TEST Karachi share", qty: "1", rate: "40000", eventId: karachi.id},
    ]});
  await saveAccountRecord(owner, expo.code, "invoices", {id: mixed.id, operation: "post"});

  const d = await dashboard(lahore.id);
  assert.equal(d.billing.invoices, 2);
  assert.equal(d.billing.invoiced, "460000.0000", "its Lahore share is billed to Lahore");
  assert.equal(d.billing.mixed.length, 1, "and the invoice is named");
  assert.equal(d.billing.mixed[0].billed, "60000.0000");
  assert.equal(d.billing.collected, "150000.0000", "no receipt is invented for the mixed invoice");
  assert.equal(d.billing.outstanding, "250000.0000", "which is why it stays out of what is still to collect");

  const k = await dashboard(karachi.id);
  assert.equal(k.billing.invoiced, "40000.0000");
  assert.equal(k.billing.mixed.length, 1);
});

test("Visitors on the dashboard are the ones counted at the gate", async () => {
  await visitorRequest(owner, expo.code, {operation: "register", eventId: lahore.id,
    name: "TEST Ayesha", phone: "03001112222", source: "WEB"});
  const second: any = await visitorRequest(owner, expo.code, {operation: "register", eventId: lahore.id,
    name: "TEST Bilal", phone: "03003334444", source: "WEB"});
  await visitorRequest(owner, expo.code, {operation: "check-in", eventId: lahore.id, visitorId: second.id});

  const d = await dashboard(lahore.id);
  assert.equal(d.visitors.registered, 2);
  assert.equal(d.visitors.admitted, 1);
  assert.equal(d.visitors.notArrived, 1);
  assert.equal(d.visitors.turnout, 50);
});

test("The dashboard refuses an expo of another company", async () => {
  const other = await db.$transaction(tx => provisionCompany(tx, owner, {code: `DS2-${suffix}`,
    name: "TEST other dashboard company", legalName: "TEST other dashboard company", businessType: "EVENTS"}),
    {timeout: 60000});
  const theirs: any = await saveAccountRecord(owner, other.code, "events", {code: `OTH-${suffix}`,
    name: "TEST other expo", startDate: day, endDate: day});
  await assert.rejects(eventDashboardView(owner, expo.code, {eventId: theirs.id}), /not found in this company/i);
});
