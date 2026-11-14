import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("TikTok services use the existing untimed payment and discount route with a required public-reading acknowledgement", async () => {
  const [booking, form, service, discountMigration, migration] = await Promise.all([
    read("src/pages/Booking.jsx"), read("src/components/booking/BookingForm.jsx"),
    read("src/services/bookingService.js"), read("supabase/migrations/20260914000000_discount_pricing_foundation.sql"), read("supabase/migrations/20261114000000_add_tiktok_service_category.sql"),
  ]);
  assert.match(booking, /service\.category === "tiktok" && !formData\.publicReadingAcknowledged/);
  assert.match(form, /I understand this reading will be performed publicly during a TikTok Live/);
  assert.match(service, /p_public_reading_acknowledged: publicReadingAcknowledged/);
  assert.match(migration, /category in \('live', 'voice_memo', 'tiktok'\)/);
  assert.match(migration, /category in \('voice_memo', 'tiktok'\) and booking_mode = 'untimed'/);
  assert.match(migration, /Public-reading acknowledgement is required for TikTok services/);
  assert.match(migration, /public_reading_acknowledged boolean not null default false/);
  assert.match(discountMigration, /where id = p_service_id and is_active is true/);
  assert.doesNotMatch(discountMigration, /booking_mode|category/);
});
