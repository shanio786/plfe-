import {randomUUID} from "node:crypto";
import {Prisma} from "@prisma/client";
import {db} from "@/lib/db";
import {audit} from "@/lib/audit";
import {AppError} from "@/lib/errors";
import {companyScope} from "@/lib/permissions";
import type {Actor} from "@/modules/core/model";
import {boothBookingSchema,boothSchema,boothTypeSchema} from "./schema";
import {authorize,dateOnly,ledgerLock,meta,record,type Tx} from "./model";
import {decimal,zero} from "./balances";
import {saveDocument} from "./documents";
import {accountingToday} from "./time";

/** A booth sold and never invoiced is the failure the whole events module exists
 * to prevent, so the invoice is raised from the booking itself. There is no
 * separate entry for anybody to forget. */

async function openEvent(tx:Tx,companyId:string,eventId:string) {
  const event=await tx.event.findFirst({where:{id:eventId,companyId,deletedAt:null}});
  if(!event)throw new AppError(404,"Event not found in this company");
  if(event.status==="CANCELLED")throw new AppError(409,"This expo is cancelled");
  return event;
}

export async function saveBoothType(tx:Tx,actor:Actor,companyId:string,raw:any) {
  const id=raw.id??randomUUID();
  const before=raw.id?await tx.boothType.findFirst({where:{id,companyId,deletedAt:null}}):null;
  if(raw.id&&!before)throw new AppError(404,"Booth type not found in this company");
  await authorize(tx,actor,companyId,before?"accounts.booth.update":"accounts.booth.create");
  const data=boothTypeSchema.parse(raw);
  await openEvent(tx,companyId,data.eventId);
  if(before&&before.eventId!==data.eventId)throw new AppError(409,"A booth type belongs to its expo");
  const values={eventId:data.eventId,code:data.code,name:data.name,
    areaSqm:data.areaSqm===null?null:decimal(data.areaSqm),rate:decimal(data.rate),active:data.active};
  const after=before
    ? await tx.boothType.update({where:{id:before.id},data:{...values,updatedBy:actor.id}})
    : await tx.boothType.create({data:{...values,id,companyId,...meta(actor)}});
  await audit(tx,actor,companyId,before?"UPDATE":"CREATE","booth_types",after.id,before,after);
  return after;
}

export async function saveBooth(tx:Tx,actor:Actor,companyId:string,raw:any) {
  const id=raw.id??randomUUID();
  const before=raw.id?await tx.booth.findFirst({where:{id,companyId,deletedAt:null}}):null;
  if(raw.id&&!before)throw new AppError(404,"Booth not found in this company");
  await authorize(tx,actor,companyId,before?"accounts.booth.update":"accounts.booth.create");
  const data=boothSchema.parse(raw);
  await openEvent(tx,companyId,data.eventId);
  if(before&&before.eventId!==data.eventId)throw new AppError(409,"A stand belongs to its expo");
  // A stand without its own rate takes the rate of its type, which is how the
  // floor is priced in practice: by stand type, with exceptions.
  let type=null;
  if(data.boothTypeId) {
    type=await tx.boothType.findFirst({where:{id:data.boothTypeId,companyId,eventId:data.eventId,deletedAt:null}});
    if(!type)throw new AppError(400,"Choose a booth type of this expo");
    if(!type.active&&(!before||before.boothTypeId!==type.id))throw new AppError(400,"That booth type is no longer in use");
  }
  const rate=data.rate===null?(type?type.rate:null):decimal(data.rate);
  if(rate===null)throw new AppError(400,"Give the stand a rate, or choose a booth type that has one");
  const values={eventId:data.eventId,boothTypeId:data.boothTypeId,number:data.number,hall:data.hall,
    areaSqm:data.areaSqm===null?(type?.areaSqm??null):decimal(data.areaSqm),rate,notes:data.notes,active:data.active};
  const after=before
    ? await tx.booth.update({where:{id:before.id},data:{...values,updatedBy:actor.id}})
    : await tx.booth.create({data:{...values,id,companyId,...meta(actor)}});
  await audit(tx,actor,companyId,before?"UPDATE":"CREATE","booths",after.id,before,after);
  return after;
}

export async function saveBooking(tx:Tx,actor:Actor,companyId:string,raw:any) {
  const id=raw.id??randomUUID();
  const before=raw.id?await tx.boothBooking.findFirst({where:{id,companyId,deletedAt:null}}):null;
  if(raw.id&&!before)throw new AppError(404,"Booking not found in this company");
  await authorize(tx,actor,companyId,before?"accounts.booth.update":"accounts.booth.create");
  await ledgerLock(tx,companyId);
  if(before&&before.status!=="RESERVED")
    throw new AppError(409,"An invoiced booking matches its invoice; cancel the invoice to change it");
  const data=boothBookingSchema.parse(raw);
  const event=await openEvent(tx,companyId,data.eventId);
  const booth=await tx.booth.findFirst({where:{id:data.boothId,companyId,eventId:event.id,deletedAt:null}});
  if(!booth)throw new AppError(400,"Choose a stand of this expo");
  if(!booth.active)throw new AppError(400,`Stand ${booth.number} is not available for sale`);
  const party=await tx.party.findFirst({where:{id:data.partyId,companyId,active:true,deletedAt:null}});
  if(!party)throw new AppError(400,"Choose an active party in this company");
  if(!party.isCustomer&&!party.isExhibitor&&!party.isSponsor)
    throw new AppError(400,"A stand is booked by a customer, exhibitor or sponsor");
  // The database also refuses this, but the message there would not name the stand.
  const live=await tx.boothBooking.findFirst({where:{companyId,boothId:booth.id,status:{not:"CANCELLED"},
    deletedAt:null,...(before?{id:{not:before.id}}:{})},include:{party:true}});
  if(live)throw new AppError(409,`Stand ${booth.number} is already held by ${live.party.name}`);

  const rate=data.rate===null?booth.rate:decimal(data.rate);
  const discount=decimal(data.discount);
  if(discount.gt(rate))throw new AppError(400,"The discount cannot exceed the stand's rate");
  const reservedUntil=data.reservedUntil?dateOnly(data.reservedUntil):null;
  if(reservedUntil&&reservedUntil<accountingToday())throw new AppError(400,"A hold cannot expire in the past");
  const values={eventId:event.id,boothId:booth.id,partyId:party.id,rate,discount,
    agreedTotal:decimal(rate.sub(discount).toFixed(4)),reservedUntil,notes:data.notes};
  const after=before
    ? await tx.boothBooking.update({where:{id:before.id},data:{...values,updatedBy:actor.id,version:{increment:1}}})
    : await tx.boothBooking.create({data:{...values,id,companyId,createdBy:actor.id,updatedBy:actor.id}});
  await audit(tx,actor,companyId,before?"UPDATE":"CREATE","booth_bookings",after.id,before,after);
  return after;
}

/** Turns the booking into an ordinary sales invoice: same tax rules, same
 * posting boundary, same approvals. The only difference is that it carries the
 * expo's tag and names the stand, and that nobody had to remember to raise it. */
export async function invoiceBooking(tx:Tx,actor:Actor,companyId:string,id:string,accountId:string,raw:any={}) {
  await authorize(tx,actor,companyId,"accounts.booth.invoice");
  await authorize(tx,actor,companyId,"accounts.invoice.create");
  await ledgerLock(tx,companyId);
  const before=await tx.boothBooking.findFirst({where:{id,companyId,deletedAt:null},
    include:{booth:true,event:true,party:true}});
  if(!before)throw new AppError(404,"Booking not found in this company");
  if(before.status==="INVOICED")throw new AppError(409,"This booking already has its invoice");
  if(before.status==="CANCELLED")throw new AppError(409,"A cancelled booking is not invoiced");
  if(before.agreedTotal.lte(0))throw new AppError(400,"A stand given away at no charge has nothing to invoice");
  const income=await record(tx,"chart",companyId,accountId);
  if(income.type!=="INCOME"||income.isGroup||!income.active)
    throw new AppError(400,"Booth income posts to an active income account");

  const date=raw.date?String(raw.date):accountingToday().toISOString().slice(0,10);
  const dueDate=raw.dueDate?String(raw.dueDate):date;
  const invoice=await saveDocument(tx,actor,companyId,"invoices",{
    kind:"INVOICE",partyId:before.partyId,date,dueDate,
    narration:`${before.event.name} — stand ${before.booth.number}`,
    lines:[{accountId:income.id,
      description:`Stand ${before.booth.number}${before.booth.hall?` (${before.booth.hall})`:""} — ${before.event.name}`,
      qty:"1.0000",rate:before.agreedTotal.toFixed(4),eventId:before.eventId,
      taxSelection:raw.taxSelection??"AUTO",taxId:raw.taxId??null,withholdingTaxId:raw.withholdingTaxId??null}],
    taxOverrideReason:raw.taxOverrideReason??null});
  const after=await tx.boothBooking.update({where:{id:before.id},
    data:{status:"INVOICED",invoiceId:invoice.id,updatedBy:actor.id,version:{increment:1}}});
  await audit(tx,actor,companyId,"UPDATE","booth_bookings",before.id,before,after);
  return {...after,invoice};
}

export async function cancelBooking(tx:Tx,actor:Actor,companyId:string,id:string,reason:string) {
  await authorize(tx,actor,companyId,"accounts.booth.cancel");
  await ledgerLock(tx,companyId);
  const before=await tx.boothBooking.findFirst({where:{id,companyId,deletedAt:null},include:{invoice:true}});
  if(!before)throw new AppError(404,"Booking not found in this company");
  if(before.status==="CANCELLED")throw new AppError(409,"This booking is already cancelled");
  if((reason??"").trim().length<5)throw new AppError(400,"Give a reason for releasing the stand");
  // Releasing a stand must never leave a live invoice behind for a stand the
  // exhibitor no longer has: the invoice is dealt with first, on its own rules.
  if(before.invoice&&before.invoice.status!=="CANCELLED")
    throw new AppError(409,`Cancel invoice ${before.invoice.number??"draft"} first; a released stand cannot keep a live invoice`);
  const after=await tx.boothBooking.update({where:{id:before.id},
    data:{status:"CANCELLED",cancelReason:reason.trim(),updatedBy:actor.id,version:{increment:1}}});
  await audit(tx,actor,companyId,"CANCEL","booth_bookings",before.id,before,after);
  return after;
}

/** The floor as it stands: every stand with who holds it and what it is worth.
 * The status is derived, never stored, so it cannot disagree with the bookings. */
export async function floorPlan(tx:Tx,companyId:string,eventId:string) {
  await openEvent(tx,companyId,eventId);
  const booths=await tx.booth.findMany({where:{companyId,eventId,deletedAt:null},
    include:{boothType:{select:{code:true,name:true}},
      bookings:{where:{status:{not:"CANCELLED"},deletedAt:null},
        include:{party:{select:{code:true,name:true}},invoice:{select:{id:true,number:true,status:true,total:true}}}}},
    orderBy:[{hall:"asc"},{number:"asc"}]});
  let sold=zero(),held=zero(),invoiced=zero();
  const rows=booths.map(booth=>{
    const booking=booth.bookings[0]??null;
    const state=!booth.active?"WITHDRAWN":!booking?"AVAILABLE":booking.status==="INVOICED"?"SOLD":"HELD";
    if(state==="SOLD"){sold=sold.add(booking!.agreedTotal);invoiced=invoiced.add(booking!.agreedTotal);}
    if(state==="HELD")held=held.add(booking!.agreedTotal);
    return {id:booth.id,number:booth.number,hall:booth.hall,
      type:booth.boothType?`${booth.boothType.code} · ${booth.boothType.name}`:null,
      areaSqm:booth.areaSqm?booth.areaSqm.toFixed(4):null,rate:booth.rate.toFixed(4),state,
      booking:booking?{id:booking.id,status:booking.status,party:booking.party.name,
        rate:booking.rate.toFixed(4),discount:booking.discount.toFixed(4),agreedTotal:booking.agreedTotal.toFixed(4),
        reservedUntil:booking.reservedUntil?booking.reservedUntil.toISOString().slice(0,10):null,
        invoice:booking.invoice?{id:booking.invoice.id,number:booking.invoice.number,
          status:booking.invoice.status,total:booking.invoice.total.toFixed(4)}:null}:null};
  });
  const counted=(state:string)=>rows.filter(r=>r.state===state).length;
  return {rows,total:rows.length,
    summary:{booths:rows.length,available:counted("AVAILABLE"),held:counted("HELD"),soldBooths:counted("SOLD"),
      withdrawn:counted("WITHDRAWN"),sold:sold.toFixed(4),heldValue:held.toFixed(4),invoiced:invoiced.toFixed(4)}};
}

/* ---------------------------------------------------------------- entry points */

export async function boothRequest(actor:Actor,companyCode:string,resource:"booth-types"|"booths"|"bookings",input:any) {
  const operation=String(input?.operation??"save");
  return db.$transaction(async tx=>{
    const company=await companyScope(tx,actor,companyCode,"accounts.booth.read");
    const companyId=company.id;
    if(resource==="booth-types")return saveBoothType(tx,actor,companyId,input);
    if(resource==="booths")return saveBooth(tx,actor,companyId,input);
    if(operation==="invoice") {
      if(!input?.id||!input?.accountId)throw new AppError(400,"Choose the booking and the income account");
      return invoiceBooking(tx,actor,companyId,String(input.id),String(input.accountId),input);
    }
    if(operation==="cancel") {
      if(!input?.id)throw new AppError(400,"Choose the booking to release");
      return cancelBooking(tx,actor,companyId,String(input.id),String(input.reason??""));
    }
    return saveBooking(tx,actor,companyId,input);
  },{timeout:30000});
}

export async function boothView(actor:Actor,companyCode:string,eventId?:string) {
  return db.$transaction(async tx=>{
    const company=await companyScope(tx,actor,companyCode,"accounts.booth.read");
    const events=await tx.event.findMany({where:{companyId:company.id,deletedAt:null,status:{not:"CANCELLED"}},
      select:{id:true,code:true,name:true,status:true,startDate:true},orderBy:[{startDate:"desc"}]});
    const chosen=eventId??events[0]?.id;
    if(!chosen)return {events,eventId:null,types:[],rows:[],total:0,summary:null};
    const types=await tx.boothType.findMany({where:{companyId:company.id,eventId:chosen,deletedAt:null},
      orderBy:{code:"asc"}});
    const floor=await floorPlan(tx,company.id,chosen);
    return {events,eventId:chosen,
      types:types.map(t=>({id:t.id,code:t.code,name:t.name,
        areaSqm:t.areaSqm?t.areaSqm.toFixed(4):null,rate:t.rate.toFixed(4),active:t.active})),
      ...floor};
  },{timeout:30000});
}

export const boothTotals=(rows:{agreedTotal:Prisma.Decimal}[])=>rows.reduce((t,r)=>t.add(r.agreedTotal),zero());
