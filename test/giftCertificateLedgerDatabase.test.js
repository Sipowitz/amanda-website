import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// This fixture uses only a disposable local PostgreSQL cluster.
test('gift certificate ledger protects service and historical relationships', (t) => {
  const fixture = new URL('../test-support/localPostgresFixture.sh', import.meta.url).pathname;
  if (spawnSync('pg_config', ['--bindir']).status !== 0) return t.skip('PostgreSQL server binaries unavailable');
  const name = `gift-ledger-${randomUUID()}`;
  const run = (...args) => spawnSync(fixture, args, { encoding: 'utf8' });
  const started = run('run', '--name', name);
  assert.equal(started.status, 0, started.stderr);
  t.after(() => run('rm', '-f', name));
  const sql = (input) => spawnSync(fixture, ['exec', '-i', name, 'psql', '-U', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8' });
  const migration = readFileSync(new URL('../supabase/migrations/20261130000000_gift_certificate_ledger.sql', import.meta.url), 'utf8');
  const setup = sql(`create schema private; create role anon; create role authenticated; create role service_role; create table public.services(id uuid primary key); create table public.bookings(id uuid primary key); ${migration}`);
  assert.equal(setup.status, 0, setup.stderr);
  const result = sql(`
    insert into public.services values ('00000000-0000-4000-8000-000000000001');
    insert into private.gift_certificate_purchases(id,service_id,service_name_snapshot,purchaser_name,purchaser_email,service_price_minor,currency,payment_method)
    values ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','Reading','Purchaser','person@example.test',5000,'USD','cash');
    insert into private.gift_certificates(id,purchase_id,code) values ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','GIFT-0123456789ABCDEF0123456789ABCDEF');
    do $$ begin
      begin delete from public.services; raise exception 'service deletion unexpectedly succeeded'; exception when foreign_key_violation then null; end;
      begin update private.gift_certificate_purchases set purchaser_name='Changed'; raise exception 'purchase update unexpectedly succeeded'; exception when raise_exception then if sqlerrm <> 'Gift certificate history is immutable.' then raise; end if; end;
      begin insert into private.gift_certificates(purchase_id,code) values ('00000000-0000-4000-8000-000000000002','GIFT-FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF'); raise exception 'duplicate issuance unexpectedly succeeded'; exception when unique_violation then null; end;
    end $$;
  `);
  assert.equal(result.status, 0, result.stderr);
});
