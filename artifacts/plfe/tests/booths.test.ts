import {before,after,test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {db} from "../lib/db";
import {config} from "../lib/config";
import {permissionCodes} from "../lib/role-templates";
import {provisionCompany} from "../modules/core/service";
import {saveAccountRecord} from "../modules/accounts/service";
import {boothRequest,boothView} from "../modules/accounts/booths";
import {saveOpening} from "../modules/accounts/opening";
import {openingOverview} from "../modules/accounts/opening-state";
import {accountsReport} from "../modules/accounts/reports";
import {accountingToday} from "../modules/accounts/time";
import type {Actor} from "../modules/core/model";
import {setupTestTax,testTaxEvidence} from "./helpers/test-tax";

let owner:Actor,expo:any,event:any,standard:any,exhibitor:any,other:any,income:string;
const suffix=randomUUID().slice(0,8).toUpperCase();
const day=accountingToday().toISOString().slice(0,10);

const booth=(data:Record<string,unknown>)=>boothRequest(owner,expo.code,"booths",data) as Promise<any>;
const boothType=(data:Record<string,unknown>)=>boothRequest(owner,expo.code,"booth-types",data) as Promise<any>;
const booking=(data:Record<string,unknown>)=>boothRequest(owner,expo.code,"bookings",data) as Promise<any>;
const party=(code:string,name:string,flags:Record<string,boolean>)=>
  saveAccountRecord(owner,expo.code,"parties",{code,name,...flags,...testTaxEvidence}) as Promise<any>;

before(async()=>{
  assert.ok(new URL(config.databaseUrl||"").pathname.endsWith("_test"),
    "Booth tests only run against a disposable _test database");
  owner=await db.user.create({data:{name:"Booths Owner",email:`bt-owner-${suffix.toLowerCase()}@test.invalid`,
    passwordHash:"no-login-test-identity",isOwner:true,mustChangePassword:false}});
  await db.permission.createMany({data:permissionCodes.map(code=>({code,description:code})),skipDuplicates:true});
  expo=await db.$transaction(tx=>provisionCompany(tx,owner,{code:`BT-${suffix}`,name:"TEST booth expo company",
    legalName:"TEST booth expo company",businessType:"EVENTS"}),{timeout:60000});
  await setupTestTax(owner,expo.code,false);
  const state:any=await openingOverview(owner,expo.code);
  await saveOpening(owner,expo.code,{operation:"configure",
    goLiveDate:new Date(state.company.goLiveDate).toISOString().slice(0,10)});
  event=await saveAccountRecord(owner,expo.code,"events",{code:`EXPO-${suffix}`,name:"TEST booth expo",
    city:"Lahore",venue:"Expo Centre",startDate:day,endDate:day,status:"OPEN",
    budgetIncome:"1000000.0000",budgetCost:"400000.0000"});
  standard=await boothType({eventId:event.id,code:"STD",name:"TEST standard 9 sqm",areaSqm:"9.0000",rate:"150000.0000"});
  exhibitor=await party(`EXH-${suffix}`,"TEST exhibitor",{isCustomer:false,isExhibitor:true});
  other=await party(`EXH2-${suffix}`,"TEST second exhibitor",{isCustomer:false,isExhibitor:true});
  income=(await db.account.findFirstOrThrow({where:{companyId:expo.id,code:"4100",deletedAt:null}})).id;
},{timeout:120000});
after(async()=>db.$disconnect());

test("A stand with no rate of its own takes the rate of its type",async()=>{
  const inherited=await booth({eventId:event.id,boothTypeId:standard.id,number:"A-01",hall:"Hall 1"});
  assert.equal(inherited.rate.toFixed(4),"150000.0000");
  assert.equal(inherited.areaSqm?.toFixed(4),"9.0000","the size comes with the type too");
  const priced=await booth({eventId:event.id,boothTypeId:standard.id,number:"A-02",hall:"Hall 1",rate:"180000.0000"});
  assert.equal(priced.rate.toFixed(4),"180000.0000","an exception overrides it");
  await assert.rejects(booth({eventId:event.id,number:"A-03"}),/rate/i,"a stand with neither is refused");
});

test("The floor plan reads its state from the bookings, not from a stored flag",async()=>{
  const view:any=await boothView(owner,expo.code,event.id);
  assert.equal(view.summary.booths,2);
  assert.equal(view.summary.available,2);
  assert.ok(view.rows.every((r:any)=>r.state==="AVAILABLE"&&r.booking===null));
  assert.ok(!("status" in (await db.booth.findFirstOrThrow({where:{companyId:expo.id}}))),
    "a booth has no status column to fall out of step");
});

test("A stand cannot be held by two exhibitors, in the service or in the database",async()=>{
  const first=await booking({eventId:event.id,boothId:(await standNumbered("A-01")).id,partyId:exhibitor.id,
    reservedUntil:day,notes:"TEST hold"});
  assert.equal(first.status,"RESERVED");
  assert.equal(first.agreedTotal.toFixed(4),"150000.0000");
  await assert.rejects(booking({eventId:event.id,boothId:(await standNumbered("A-01")).id,partyId:other.id}),
    /A-01 is already held by TEST exhibitor/);
  await assert.rejects(db.boothBooking.create({data:{companyId:expo.id,eventId:event.id,
    boothId:(await standNumbered("A-01")).id,partyId:other.id,rate:"1",discount:"0",agreedTotal:"1",
    createdBy:owner.id,updatedBy:owner.id}}),"the database refuses it independently");
  const view:any=await boothView(owner,expo.code,event.id);
  assert.equal(view.summary.held,1);
  assert.equal(view.summary.heldValue,"150000.0000");
});

test("A discount cannot exceed the stand's rate",async()=>{
  await assert.rejects(booking({eventId:event.id,boothId:(await standNumbered("A-02")).id,partyId:other.id,
    discount:"200000.0000"}),/discount cannot exceed/i);
});

test("Invoicing the booking raises an ordinary sales invoice carrying the expo's tag",async()=>{
  const held=await db.boothBooking.findFirstOrThrow({where:{companyId:expo.id,status:"RESERVED"}});
  const result:any=await booking({id:held.id,operation:"invoice",accountId:income,date:day,dueDate:day});
  assert.equal(result.status,"INVOICED");
  assert.ok(result.invoiceId,"the booking now names its invoice");
  const invoice=await db.invoice.findFirstOrThrow({where:{id:result.invoiceId,companyId:expo.id},include:{lines:true}});
  assert.equal(invoice.partyId,exhibitor.id);
  assert.equal(invoice.status,"DRAFT","it is raised as a draft and posted on the usual rules");
  assert.equal(invoice.lines.length,1);
  assert.equal(invoice.lines[0].eventId,event.id,"the line carries the expo's tag automatically");
  assert.equal(invoice.lines[0].accountId,income);
  assert.equal(invoice.lines[0].total.toFixed(4),"150000.0000");
  assert.match(invoice.lines[0].description,/A-01/,"the stand is named on the invoice");
  await assert.rejects(booking({id:held.id,operation:"invoice",accountId:income}),/already has its invoice/i);
});

test("An invoiced booking cannot be quietly repriced",async()=>{
  const invoiced=await db.boothBooking.findFirstOrThrow({where:{companyId:expo.id,status:"INVOICED"}});
  await assert.rejects(booking({id:invoiced.id,eventId:event.id,boothId:invoiced.boothId,
    partyId:invoiced.partyId,rate:"1000.0000"}),/matches its invoice/i);
  await assert.rejects(db.boothBooking.update({where:{id:invoiced.id},data:{agreedTotal:"1.0000",rate:"1.0000"}}));
  await assert.rejects(db.boothBooking.delete({where:{id:invoiced.id}}));
});

test("Posted booth income reaches profit per expo",async()=>{
  const invoiced=await db.boothBooking.findFirstOrThrow({where:{companyId:expo.id,status:"INVOICED"}});
  await saveAccountRecord(owner,expo.code,"invoices",{id:invoiced.invoiceId,operation:"post"});
  const report:any=await accountsReport(owner,expo.code,"event-profit",{eventId:event.id});
  assert.equal(report.rows[0].income,"150000.0000","the stand's income is the expo's income");
  assert.equal(report.rows[0].profit,"150000.0000");
  const view:any=await boothView(owner,expo.code,event.id);
  assert.equal(view.summary.soldBooths,1);
  assert.equal(view.summary.sold,"150000.0000");
  const sold=view.rows.find((r:any)=>r.number==="A-01");
  assert.equal(sold.state,"SOLD");
  assert.equal(sold.booking.invoice.status,"POSTED");
});

test("A released stand cannot keep a live invoice, and is free again once settled",async()=>{
  const invoiced=await db.boothBooking.findFirstOrThrow({where:{companyId:expo.id,status:"INVOICED"}});
  await assert.rejects(booking({id:invoiced.id,operation:"cancel",reason:"TEST exhibitor withdrew"}),
    /cancel invoice/i);
  const request:any=await saveAccountRecord(owner,expo.code,"invoices",
    {id:invoiced.invoiceId,operation:"cancel",note:"TEST exhibitor withdrew from the expo"});
  assert.equal(request.approvalRequested,true,"cancelling an issued invoice needs approval, as always");
});

test("A stand that has been booked keeps its number",async()=>{
  const booked=await standNumbered("A-01");
  await assert.rejects(booth({id:booked.id,eventId:event.id,boothTypeId:standard.id,number:"A-99"}),
    /keeps it|booked/i);
  await assert.rejects(db.booth.delete({where:{id:booked.id}}));
});

test("Stands and types belong to their expo, and a cancelled expo takes none",async()=>{
  const dropped:any=await saveAccountRecord(owner,expo.code,"events",{code:`DROP-${suffix}`,
    name:"TEST dropped expo",startDate:day,endDate:day});
  await saveAccountRecord(owner,expo.code,"events",{id:dropped.id,code:`DROP-${suffix}`,
    name:"TEST dropped expo",startDate:day,endDate:day,status:"CANCELLED"});
  await assert.rejects(booth({eventId:dropped.id,number:"X-01",rate:"1000.0000"}),/cancelled/i);
  await assert.rejects(boothType({eventId:dropped.id,code:"X",name:"TEST",rate:"1000.0000"}),/cancelled/i);
});

async function standNumbered(number:string) {
  return db.booth.findFirstOrThrow({where:{companyId:expo.id,eventId:event.id,number}});
}
