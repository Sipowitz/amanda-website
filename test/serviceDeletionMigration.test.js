import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("service deletion is database-enforced, preserves history, and reorders only its category", async () => {
  const migration = await read("supabase/migrations/20261114001000_safe_service_deletion.sql");
  assert.match(migration, /perform private\.require_admin\(\)/);
  assert.match(migration, /lock table public\.services in share row exclusive mode/);
  for (const relation of ["public.bookings", "private.booking_pricing", "private.discount_code_services", "public.service_payment_settings"]) {
    assert.match(migration, new RegExp(`exists \\(select 1 from ${relation.replaceAll(".", "\\.")}`));
  }
  assert.match(migration, /delete from public\.services where id = selected_service\.id/);
  assert.match(migration, /where category = selected_service\.category/);
  assert.match(migration, /display_order = item_index \* 10/);
  assert.match(migration, /can_delete boolean/);
});
