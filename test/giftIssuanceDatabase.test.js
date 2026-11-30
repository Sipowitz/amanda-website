import test from "node:test";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";

const run = promisify(execFile);
const fixture = new URL("../test-support/localPostgresFixture.sh",import.meta.url).pathname;
test("signed result race issues one certificate, sale and initial delivery",async t=>{
 const cluster="gift-issue-"+randomUUID();
 await run(fixture,["run","--name",cluster]);
 t.after(()=>run(fixture,["rm","-f",cluster]));
 const sql=async query=>(await run(fixture,["exec",cluster,"psql","-U","postgres","-XqAt","-v","ON_ERROR_STOP=1","-c",query])).stdout.trim();
 await sql(`create schema private; create schema extensions; create extension pgcrypto with schema extensions;
 create role anon; create role authenticated; create role service_role;
 create table services(id uuid primary key,name text,slug text,price_amount integer,currency text,is_active boolean,payment_required boolean,payment_flow text,category text,display_order integer);
 create table bookings(id uuid primary key);`);
 for (const name of ["20261130000000_gift_certificate_ledger","20261130001000_gift_certificate_issuance"])
 await sql(await readFile(new URL("../supabase/migrations/"+name+".sql",import.meta.url),"utf8"));
 const service=randomUUID(), request=randomUUID(),token="a".repeat(64);
 await sql(`insert into services values('${service}','Reading','reading',3500,'USD',true,true,'direct_payment','live',1)`);
 assert.equal(await sql("select count(*) from gift_services()"),"0");
 await sql(`insert into private.gift_certificate_settings values('${service}',true,now());
 select start_gift_purchase('${service}','{"name":"Pat","email":"pat@example.test"}',3500,'${token}','${request}');
 select gift_attempt('${request}','${token}','shop')`);
 const record=amount=>`select record_gift_payment('${request}','pay','shop',${amount},'USD','COMPLETED')`;
 await assert.rejects(sql(record(1)),/Inconsistent payment/);
 await Promise.all([sql(record(3500)),sql(record(3500))]);
 assert.equal(await sql("select count(*),sum(amount_minor) from private.gift_certificate_financial_events"),"1|3500");
 assert.equal(await sql("select count(*) from private.gift_certificate_delivery_jobs"),"1");
 assert.equal(await sql("select count(*) from private.gift_certificates"),"1");
 await assert.rejects(sql("set role anon; select * from private.gift_certificates"),/permission denied/);
});
