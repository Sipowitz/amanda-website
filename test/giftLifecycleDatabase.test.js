import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

const read = (file) => readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
const functionSql = (sql, name) => {
  const escaped = name.replaceAll(".", "\\.");
  const result = sql.match(new RegExp(`create(?: or replace)? function ${escaped}\\([^]*?\\n\\$\\$;`))?.[0];
  assert.ok(result, `Missing effective function ${name}`);
  return result;
};

// This executes the current direct-payment RPC bodies, rather than a
// reimplementation, in an isolated PostgreSQL fixture with their required
// schema dependencies. It never contacts Supabase or Square.
test("certificate booking, delivery and financial lifecycle", { timeout: 600000 }, async (t) => {
  const dockerAvailable = spawnSync("docker", ["image", "inspect", "postgres:17"], { stdio: "ignore" }).status === 0;
  const localAvailable = spawnSync("pg_config", ["--bindir"], { stdio: "ignore" }).status === 0;
  if (!dockerAvailable && !localAvailable) {
    t.skip("Requires Docker with postgres:17 or local PostgreSQL server binaries.");
    return;
  }
  const fixtureCommand = dockerAvailable ? "docker" : new URL("../test-support/localPostgresFixture.sh", import.meta.url).pathname;
  const container = `amanda-discount-lifecycle-${randomUUID()}`;
  const exec = (args, input) => new Promise((resolve, reject) => {
    const child = spawn(fixtureCommand, args, { stdio: ["pipe", "pipe", "pipe"] });
    let output = "", error = "";
    child.stdout.on("data", (data) => { output += data; });
    child.stderr.on("data", (data) => { error += data; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(output.trim()) : reject(new Error(error)));
    child.stdin.end(input);
  });
  await exec(["run", "--rm", "-d", "--name", container, "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:17"]);
  t.after(() => exec(["rm", "-f", container]));
  const query = (sql) => exec(["exec", "-i", "-e", "PGOPTIONS=-c statement_timeout=10000", container,
    "psql", "-h", "127.0.0.1", "-U", "postgres", "-XqAt", "-v", "ON_ERROR_STOP=1"], sql);
  for (let attempt = 0; ; attempt += 1) {
    try { await query("select 1;"); break; } catch (error) {
      if (attempt === 50) throw error;
      await delay(100);
    }
  }

  const [security, phaseOne, current, supersession, discount, stageTwo, stageThree, stageFour, adminServices] = await Promise.all([
    read("20260817185300_booking_security_admin_foundation.sql"),
    read("20260818001000_direct_payment_phase_one.sql"),
    read("20260908000000_business_timezone_slot_expiry.sql"),
    read("20260906000000_payment_failure_supersession.sql"),
    read("20260914000000_discount_pricing_foundation.sql"),
    read("20260915000000_discount_aware_booking_creation.sql"),
    read("20260915001000_discount_revalidation_and_redemption.sql"),
    read("20260915002000_discount_customer_quote_api.sql"),
    read("20261004000000_admin_managed_services.sql"),
  ]);
  const adminId = randomUUID();
  const attempts = phaseOne.match(/create table private\.payment_attempts \([^]*?\n\);/)?.[0];
  const access = phaseOne.match(/create table private\.booking_payment_access \([^]*?\n\);/)?.[0];
  const events = phaseOne.match(/create table private\.payment_webhook_events \([^]*?\n\);/)?.[0];
  assert.ok(attempts && access && events);
  await query(`
    create schema auth; create schema extensions; create extension pgcrypto with schema extensions;
    create role anon; create role authenticated; create role service_role bypassrls;
    create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
    create function auth.uid() returns uuid language sql as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    ${security}
    insert into auth.users(id) values ('${adminId}');
    insert into public.admin_users(user_id) values ('${adminId}');
    create table public.services (
      id uuid primary key default gen_random_uuid(), slug text unique not null, name text not null,
      booking_mode text not null, duration_minutes integer, price_amount integer not null,
      currency text not null default 'USD', payment_required boolean not null default true,
      is_active boolean not null default true, payment_flow text not null default 'direct_payment',
      display_order integer not null default 0, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    grant all on table public.services to authenticated, service_role;
    create function public.get_active_services()
    returns table (id uuid, slug text, name text, booking_mode text, duration_minutes integer,
      price_amount integer, currency text, payment_required boolean, payment_flow text, display_order integer)
    language sql stable security definer set search_path='' as $$
      select service.id,service.slug,service.name,service.booking_mode,service.duration_minutes,
        service.price_amount,service.currency,service.payment_required,service.payment_flow,service.display_order
      from public.services service where service.is_active order by service.display_order,service.name;
    $$;
    grant execute on function public.get_active_services() to anon, authenticated, service_role;
    create table public.availability_slots (
      id uuid primary key default gen_random_uuid(), slot_date date not null,
      slot_time text not null, is_available boolean not null default true
    );
    create table public.bookings (
      id uuid primary key default gen_random_uuid(), service_id uuid not null references public.services(id),
      slot_id uuid references public.availability_slots(id), service_name_snapshot text not null,
      service_booking_mode_snapshot text not null, service_duration_minutes_snapshot integer,
      service_price_amount_snapshot integer not null, service_currency_snapshot text not null,
      service_payment_flow_snapshot text, status text not null, payment_status text not null,
      amount_due numeric not null, amount_paid numeric not null default 0, customer_name text not null,
      customer_email text not null, customer_phone text, customer_message text, paid_at timestamptz,
      payment_method text, payment_reference text, confirmed_at timestamptz, updated_at timestamptz default now()
    );
    create unique index bookings_one_active_booking_per_slot on public.bookings(slot_id)
      where status in ('pending','pending_payment','confirmed','completed','no_show');
    create table public.booking_email_config (id boolean primary key, admin_email text, admin_name text);
    insert into public.booking_email_config values (true, 'admin@example.test', 'Admin');
    create function public.queue_booking_email(uuid,text,text,text,jsonb) returns boolean language sql as $$ select true $$;
    create function private.slot_is_future(date,text,timestamptz default clock_timestamp()) returns boolean
      language sql as $$ select $1 >= current_date $$;
    ${access}
    ${attempts}
    ${events}
    create unique index payment_attempts_provider_payment_unique on private.payment_attempts(provider, provider_payment_id)
      where provider_payment_id is not null;
    create unique index payment_attempts_one_active_per_booking on private.payment_attempts(booking_id)
      where status in ('reserved','processing','unknown');
    ${functionSql(current, "public.create_pending_payment_booking")}
    ${functionSql(current, "public.begin_payment_attempt")}
    ${functionSql(current, "public.mark_payment_attempt_processing")}
    ${functionSql(supersession, "private.expire_payment_booking_if_current")}
    ${functionSql(supersession, "public.fail_payment_attempt")}
    ${functionSql(supersession, "public.record_provider_payment_result")}
    insert into public.services(slug,name,booking_mode,duration_minutes,price_amount)
      values ('voice','Voice Memo Reading','untimed',null,2000),
        ('private','Private Readings','timed',60,8500),
        ('wheel','Wheel of the Year','timed',60,6000);
    ${discount}
    ${stageTwo}
    ${stageThree}
    ${stageFour}
    ${adminServices}
  `);

  const admin = (sql) => query(`set role authenticated; set request.jwt.claims='${JSON.stringify({ role: "authenticated", sub: adminId })}'; ${sql}`);
  await query(`alter table public.services add column category text not null default 'voice_memo'; alter table public.bookings add column is_test boolean not null default false;`);
  await query(await read("20261129000000_single_use_discounts.sql"));
  await query(await read("20261129001000_fix_single_use_mapping_trigger.sql"));
  await query(`create function private.update_booking_status(p_booking_id uuid,p_status text) returns public.bookings language plpgsql security definer set search_path='' as $$
    declare result public.bookings%rowtype; begin update public.bookings set status=p_status where id=p_booking_id returning * into result; return result; end; $$;`);
  await query(await read("20261129002000_allow_discount_settled_booking_outcomes.sql"));
  await query(`alter table public.availability_slots add column starts_at timestamptz;
   create function public.cancel_booking(uuid) returns boolean language sql as $$ select false $$;
   create function private.cancel_booking(uuid) returns boolean language sql as $$ update public.bookings set status='cancelled' where id=$1 returning true $$;
   create function public.get_business_timezone() returns text language sql as $$ select 'America/Chicago'::text $$;`);
  await query(functionSql(await read("20260923000000_customer_timed_booking_24_hour_cutoff.sql"),"private.slot_is_bookable_for_customer"));
  for(const name of ["000000_gift_certificate_ledger","001000_gift_certificate_issuance","002000_gift_delivery","003000_gift_redemption","004000_gift_management","005000_gift_adjustments","006000_gift_reporting"]) await query(await read("20261130"+name+".sql"));
  const service=await query("select id from services where slug='voice'");
  const details=JSON.stringify({name:"Pat",email:"pat@example.test"});
  const issue=(method,amount,id=randomUUID())=>admin(`select issue_manual_gift('${id}','${service}','${details}','${method}',${amount},true)`);
  const cert=await issue("cash",2300);
  const comp=await issue("complimentary",0);
  await assert.rejects(query("set role anon;select admin_gifts()"));
  const delivery=JSON.parse(await query("select claim_gift_delivery()"));
  await query(`select finish_gift_delivery('${delivery.id}','${delivery.lease}',null); update private.gift_certificate_delivery_jobs set available_at=now() where id='${delivery.id}';`);
  await query(`update services set price_amount=9000,is_active=false where id='${service}'`);
  const code=await query(`select code from private.gift_certificates where id='${cert}'`);
  const quote=JSON.parse(await query(`select quote_gift('${service}','${code}')`));
  assert.equal(quote.original_amount_minor,9000);
  const confirm=id=>query(`select confirm_gift_booking('${id}','${service}','Guest','guest@example.test',null,'Question',null,'${code}','${quote.review_guard}')`).then(JSON.parse);
  const requests=[randomUUID(),randomUUID()];
  const results=await Promise.all(requests.map(confirm));
  const winner=results.findIndex(r=>r.created);
  assert.equal(results.filter(r=>r.created).length,1);
  const booking=results[winner].booking_id;
  assert.equal((await confirm(requests[winner])).booking_id,booking);
  assert.equal(await query(`select certificate_settled from bookings where id='${booking}'`),"t");
  await admin(`select cancel_booking('${booking}')`);
  await query(`update services set is_active=true where id='${service}'`);
  await admin(`select manage_gift('${cert}','replace','Cancelled appointment','${service}')`);
  await assert.rejects(admin(`select manage_gift('${cert}','replace','Second','${service}')`));
  assert.equal(await query("select sum(amount_minor) from private.gift_certificate_financial_events"),"2300");
  assert.equal(JSON.parse(await admin("select get_admin_stats()")).period_totals.all_time.value_by_currency[0].value_minor,2300);
  assert.ok(JSON.parse(await admin("select admin_gifts()")).certificates.some(c=>c.id===comp));
  const timed=await query("select id from services where slug='private'");
  const timedCert=await admin(`select issue_manual_gift(gen_random_uuid(),'${timed}','${details}','complimentary',0,false)`);
  const timedCode=await query(`select code from private.gift_certificates where id='${timedCert}'`);
  const guard=await query(`select quote_gift('${timed}','${timedCode}')->>'review_guard'`);
  const makeSlot=hours=>query(`insert into public.availability_slots(slot_date,slot_time,starts_at) values(current_date+4,'14:00',now()+interval '${hours} hours') returning id`);
  const bookSlot=slot=>query(`select confirm_gift_booking(gen_random_uuid(),'${timed}','Guest','guest@example.test',null,null,'${slot}','${timedCode}','${guard}')`).then(JSON.parse);
  await assert.rejects(bookSlot(await makeSlot(20)),/24 hours/);
  const timedBooking=await bookSlot(await makeSlot(72));
  await admin(`select reschedule_gift_booking('${timedCert}','${await makeSlot(73)}','Customer request')`);
  await admin(`select update_booking_status('${timedBooking.booking_id}','no_show')`);
  assert.equal(await query(`select count(*) from private.gift_certificate_redemptions where booking_id='${timedBooking.booking_id}'`),"1");
  await admin(`select set_gift_sales('${service}',true)`);
  const request=randomUUID(), token="a".repeat(64);
  const checkout=`select start_gift_purchase('${service}','${details}',9000,'${token}','${request}')`;
  await query(checkout);
  await query(`update services set price_amount=9100 where id='${service}'`);
  await assert.rejects(query(`select gift_attempt('${request}','${token}','shop')`),/unavailable/);
  await query(`update services set price_amount=9000 where id='${service}';select gift_attempt('${request}','${token}','shop')`);
  await query(`select record_gift_payment('${request}','online','shop',9000,'USD','PENDING')`);
  assert.equal(await query(`select gift_attempt('${request}','${token}')->>'status'`),"unknown");
  await query(`select record_gift_payment('${request}','online','shop',9000,'USD','COMPLETED')`);
  const online=await query("select code from private.gift_certificates c join private.gift_certificate_payment_attempts a on a.purchase_id=c.purchase_id where provider_payment_id='online'");
  const onlineGuard=await query(`select quote_gift('${service}','${online}')->>'review_guard'`);
  const refund=(id,value)=>query(`select gift_adjustment('online','shop','${id}','refund','COMPLETED','USD',${value})`);
  const [,redemption]=await Promise.all([refund("partial",1000),query(`select confirm_gift_booking(gen_random_uuid(),'${service}','Gift','g@example.test',null,'Reading',null,'${online}','${onlineGuard}')`).then(JSON.parse)]);
  assert.equal(await query(`select state from private.gift_certificates where code='${online}'`),"blocked");
  if(redemption.created)assert.equal(await query(`select status from bookings where id='${redemption.booking_id}'`),"confirmed");
  await Promise.all([refund("rest",8000),refund("rest",8000)]);
  assert.equal(await query(`select state from private.gift_certificates where code='${online}'`),"revoked");
  assert.equal(JSON.parse(await admin("select get_admin_stats()")).period_totals.all_time.value_by_currency[0].value_minor,2300);
});
