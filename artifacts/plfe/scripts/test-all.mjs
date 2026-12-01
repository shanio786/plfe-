// Local helper: run every suite the way the project's own runners expect, and
// report one pass/fail line each.
//
// company-provisioning asserts an empty database and then deactivates a company
// and adds a role, so it cannot share a database with the rest: it gets its own.
import dotenv from "dotenv";
import {spawnSync} from "node:child_process";
import {readdirSync} from "node:fs";
import path from "node:path";
import {PrismaClient} from "@prisma/client";

dotenv.config({path:[".env","../../.env"],quiet:true});
const main=process.env.TEST_DATABASE_URL;
if(!main||!new URL(main).pathname.endsWith("_test")) throw new Error("need a _test database");
const provUrl=new URL(main);
provUrl.pathname=`/${provUrl.pathname.slice(1).replace(/_test$/,"")}_provisioning_test`;
const prov=provUrl.toString();
const provName=provUrl.pathname.slice(1);

const keep=["_prisma_migrations","business_types","permissions"];
async function empty(url){
  const db=new PrismaClient({datasources:{db:{url}}});
  const tables=await db.$queryRawUnsafe(
    `select tablename from pg_tables where schemaname='public' and tablename <> all($1::text[])`,keep);
  // The accounting tables carry BEFORE TRUNCATE guards on purpose. Emptying a
  // disposable test database is the one case where they have to stand aside,
  // so they are switched off for the statement and switched straight back on.
  for(const t of tables) await db.$executeRawUnsafe(`alter table "public"."${t.tablename}" disable trigger user`);
  await db.$executeRawUnsafe(`truncate table ${tables.map(t=>`"public"."${t.tablename}"`).join(",")} restart identity cascade`);
  for(const t of tables) await db.$executeRawUnsafe(`alter table "public"."${t.tablename}" enable trigger user`);
  // The reference rows the migrations install, restored in case a wipe took them.
  await db.$executeRawUnsafe(`insert into enrollment_guard(id) values (1) on conflict do nothing`);
  await db.$executeRawUnsafe(`insert into business_types values ('EVENTS','Events','EVENTS'),('RETAIL','Retail','RETAIL') on conflict do nothing`);
  await db.$disconnect();
  console.log(`emptied ${tables.length} tables in ${new URL(url).pathname.slice(1)}`);
}

// Create the provisioning database if this machine has not got one yet.
const admin=new PrismaClient({datasources:{db:{url:main}}});
const exists=await admin.$queryRawUnsafe(`select 1 from pg_database where datname=$1`,provName);
if(!exists.length){await admin.$executeRawUnsafe(`create database "${provName}"`);console.log(`created ${provName}`);}
await admin.$disconnect();

const envFor=url=>({...process.env,DATABASE_URL:url,PLFE_DATABASE_URL:url,
  UPLOAD_DIR:path.resolve("var/test-uploads/accounts")});
const migrate=url=>spawnSync("prisma",["migrate","deploy"],{env:envFor(url),encoding:"utf8",shell:true});
for(const url of [main,prov]) {
  const r=migrate(url);
  if(r.status!==0){console.log((r.stdout||"")+(r.stderr||""));process.exit(1);}
}
await empty(prov);
await empty(main);
console.log("");

const provisioning="company-provisioning.test.ts";
const rest=readdirSync("tests").filter(f=>f.endsWith(".test.ts")&&f!==provisioning).sort();
let bad=0;
for(const [f,url] of [[provisioning,prov],...rest.map(f=>[f,main])]) {
  const r=spawnSync("tsx",["--test","--test-concurrency=1",`tests/${f}`],
    {env:envFor(url),encoding:"utf8",shell:true,maxBuffer:1<<28});
  const out=(r.stdout||"")+(r.stderr||"");
  const pass=(out.match(/^# pass (\d+)$/m)||[])[1]??"?";
  const fail=(out.match(/^# fail (\d+)$/m)||[])[1]??"?";
  if(fail!=="0") bad++;
  console.log(`${f.replace(".test.ts","").padEnd(24)} pass ${String(pass).padStart(3)}  fail ${fail}`);
  if(fail!=="0"&&fail!=="?") console.log(out.split("\n").filter(l=>/not ok|error:|failureType|code:|AssertionError|expected|actual/.test(l)).slice(0,30).join("\n"));
  if(fail==="?") console.log(out.slice(-3000));
}
console.log(bad===0?"\nALL GREEN":`\n${bad} suite(s) failing`);
process.exit(bad===0?0:1);
