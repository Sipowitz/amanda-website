import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("TikTok services require a username, omit acknowledgements and always use full-price checkout", async () => {
  const [booking, form, service, adminService, migration, adminCard, emailTemplate] = await Promise.all([
    read("src/pages/Booking.jsx"), read("src/components/booking/BookingForm.jsx"),
    read("src/services/bookingService.js"), read("src/services/adminService.js"), read("supabase/migrations/20261114002000_tiktok_username_and_full_price.sql"), read("src/components/admin/bookings/BookingCard.jsx"), read("supabase/functions/process-booking-emails/templates/booking.ts"),
  ]);
  assert.match(form, /TikTok username/);
  assert.match(form, /placeholder="@username"/);
  assert.match(form, /md:grid-cols-2[\s\S]*isTikTokReading/);
  assert.doesNotMatch(form, /publicReadingAcknowledged|performed publicly during a TikTok Live/);
  assert.doesNotMatch(booking, /Share your contact details and question\. Your reading will be performed publicly during a TikTok Live broadcast/);
  assert.match(booking, /!isTikTokReading && <div/);
  assert.match(booking, /Enter your TikTok username/);
  assert.match(booking, /Enter a TikTok username using letters, numbers, underscores, or periods/);
  assert.match(booking, /showDiscountCode=\{usesDirectPayment && !isTikTokReading\}/);
  assert.match(service, /p_tiktok_username: tiktokUsername/);
  assert.match(adminService, /service\.category !== "tiktok"/);
  assert.match(migration, /tiktok_username text/);
  assert.match(migration, /TikTok services are not eligible for discounts/);
  assert.match(migration, /TikTok services cannot be selected for discounts/);
  assert.match(migration, /private\.normalize_tiktok_username/);
  assert.match(adminCard, /TikTok username/);
  assert.match(emailTemplate, /TikTok username/);
});
