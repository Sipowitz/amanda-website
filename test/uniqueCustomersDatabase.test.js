import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const read = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
const statsFunction = sql => sql.slice(sql.indexOf('create or replace function public.get_admin_stats('));

test('unique customers use successful booking emails and independent Chicago periods', { timeout: 120000 }, async t => {
  const docker = spawnSync('docker', ['image', 'inspect', 'postgres:17'], { stdio: 'ignore' }).status === 0;
  if (!docker && spawnSync('pg_config', ['--bindir'], { stdio: 'ignore' }).status !== 0) {
    t.skip('Requires PostgreSQL server binaries or Docker postgres:17'); return;
  }
  const command = docker ? 'docker' : new URL('../test-support/localPostgresFixture.sh', import.meta.url).pathname;
  const name = `amanda-unique-${randomUUID()}`;
  const exec = (args, input) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { err += d; });
    child.on('error', reject); child.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(err)));
    child.stdin.end(input);
  });
  await exec(['run', '--rm', '-d', '--name', name, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17']);
  t.after(() => exec(['rm', '-f', name]));
  const query = sql => exec(['exec', '-i', name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1'], sql);
  for (let attempt = 0; ; attempt += 1) {
    try { await query('select 1'); break; } catch (error) {
      if (attempt === 50) throw error;
      await delay(100);
    }
  }
  const security = await read('20260817185300_booking_security_admin_foundation.sql');
  await query(`
    create schema auth; create role anon; create role authenticated; create role service_role;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
    create function auth.jwt() returns jsonb language sql as $$ select current_setting('request.jwt.claims',true)::jsonb $$;
    ${security}
    create function public.get_business_timezone() returns text language sql as $$ select 'America/Chicago'::text $$;
    create table public.bookings(id uuid primary key default gen_random_uuid(), service_id uuid,
      service_name_snapshot text default 'Reading', customer_email text, is_test boolean default false,
      status text default 'confirmed', payment_status text default 'paid', paid_at timestamptz,
      confirmed_at timestamptz, slot_date date default '2030-01-01');
    create table private.booking_pricing(booking_id uuid,service_id uuid,final_amount_minor integer,currency text);
    create table private.gift_certificate_purchases(id uuid,service_id uuid,service_name_snapshot text,is_test boolean);
    create table private.gift_certificate_financial_events(purchase_id uuid,created_at timestamptz,amount_minor integer,currency text);
    ${statsFunction(await read('20261201000000_gift_test_classification.sql'))}
    grant execute on function public.get_admin_stats(timestamptz) to authenticated,service_role;
  `);
  const stats = async () => JSON.parse(await query(`set request.jwt.claims='{"role":"service_role"}'; select public.get_admin_stats('2026-07-15T12:00:00Z');`));
  const insert = (email, at, extras = {}) => {
    const { payment = 'paid', status = 'confirmed', isTest = false } = extras;
    return query(`insert into public.bookings(customer_email,paid_at,confirmed_at,payment_status,status,is_test)
      values (${email === null ? 'null' : `'${email.replaceAll("'", "''")}'`},${payment === 'paid' && at ? `'${at}'` : 'null'},${at ? `'${at}'` : 'null'},'${payment}','${status}',${isTest});`);
  };
  const today = '2026-07-15T06:00:00Z';
  await insert('Repeat@Example.test', today);
  await insert('  repeat@example.test  ', today);
  await insert('\tREPEAT@example.test\n', today);
  await insert('test@example.test', today, { isTest: true });
  await insert('recipient@example.test', today, { payment: 'waived' }); // Certificate redemption uses waived + confirmed_at.
  await insert('complimentary@example.test', today, { payment: 'waived', status: 'completed' });
  await insert('discount@example.test', today, { payment: 'waived' });
  for (const status of ['pending', 'pending_payment', 'payment_expired', 'cancelled'])
    await insert('unpaid@example.test', today, { payment: 'unpaid', status });
  await insert('unconfirmed@example.test', null, { payment: 'waived' });
  await insert('pending-waiver@example.test', today, { payment: 'waived', status: 'pending' });
  for (const email of [null, '', '  ', '\t\n']) await insert(email, today);
  await insert('yesterday@example.test', '2026-07-15T04:59:59Z');
  await insert('sunday@example.test', '2026-07-13T04:59:59Z');
  await insert('june@example.test', '2026-07-01T04:59:59Z');
  await insert('lastyear@example.test', '2026-01-01T05:59:59Z');
  await insert('repeat@example.test', '2026-06-10T12:00:00Z');
  await insert('future@example.test', '2026-07-15T12:00:01Z');
  await insert('missing-date@example.test', null);
  // Certificate purchases alone contribute revenue, never a customer.
  await query(`insert into private.gift_certificate_purchases values(gen_random_uuid(),gen_random_uuid(),'Certificate only',false);
    insert into private.gift_certificate_financial_events select id,'${today}',1000,'USD' from private.gift_certificate_purchases;`);
  const before = await stats();
  await query(await read('20261211000000_admin_unique_customers.sql'));
  const result = await stats();
  await t.test('normalization, settled bookings, exclusions, missing emails and period boundaries', () => {
    const expected = { today: [4,10], week: [5,11], month: [6,12], year: [7,14], all_time: [8,15] };
    for (const [period, [customers, bookings]] of Object.entries(expected)) {
      assert.equal(result.period_totals[period].unique_customer_count, customers, period);
      assert.equal(result.period_totals[period].eligible_booking_count, bookings, period);
    }
  });
  await t.test('financial values and paid booking statistics are preserved', () => {
    const originalShape = structuredClone(result);
    for (const row of Object.values(originalShape.period_totals)) {
      delete row.unique_customer_count; delete row.eligible_booking_count;
    }
    assert.deepEqual(originalShape, before);
  });
  await t.test('counts restore on unmark and the API reveals no emails', async () => {
    await query("update public.bookings set is_test=false where customer_email='test@example.test';");
    const restored = await stats();
    assert.equal(restored.period_totals.today.unique_customer_count, 5);
    assert.equal(restored.period_totals.today.eligible_booking_count, 11);
    assert.doesNotMatch(JSON.stringify(restored), /@|customer_email/);
    await assert.rejects(query("set role authenticated; set request.jwt.claims='{\"role\":\"authenticated\"}'; select public.get_admin_stats();"), /Administrator/);
    await assert.rejects(query('set role anon; select public.get_admin_stats();'), /permission denied/);
  });
});
