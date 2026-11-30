import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "../test-support/timedCheckoutHarness.js";
const code = "GC-ABCD-2345";
const quote = {
  accepted: true,
  gift: true,
  canonical_code: code,
  original_amount_minor: 9900,
  discount_percentage: 100,
  discount_amount_minor: 9900,
  final_amount_minor: 0,
  currency: "USD",
  review_guard: "a".repeat(64),
};
function giftSession() {
  return new Map([
    [
      "amanda:gift-booking",
      JSON.stringify({
        code,
        service: {
          id: "service",
          slug: "private-readings",
          name: "Reading",
          booking_mode: "timed",
          payment_flow: "direct_payment",
          price_amount: 9900,
          currency: "USD",
        },
      }),
    ],
  ]);
}
async function select(run) {
  await run.click("Select date");
  await run.click("Select slot");
}
test("gift entry survives appointment selection and confirms without Square", async (t) => {
  let confirmed = 0,
    square = 0;
  const run = await mount(t, {
    emptySession: true,
    session: giftSession(),
    transport: {
      quote: async () => quote,
      create: async () => {
        throw Error("Unexpected paid checkout");
      },
      createDiscounted: async (payload) => {
        assert.equal(payload.discountCode, code);
        assert.ok(payload.freeRequestId);
        confirmed++;
        return { created: true, bookingId: "booking", discountSettled: true };
      },
      initialize: async () => {
        square++;
        throw Error("Square must not initialize");
      },
    },
    square: {
      payments() {
        square++;
        throw Error("Square must not initialize");
      },
    },
  });
  await select(run);
  await select(run); // Changing the appointment must retain certificate coverage.
  const display = JSON.stringify(run.root.toJSON());
  assert.ok(display.includes("Covered by gift certificate"));
  assert.ok(display.includes("$0.00"));
  assert.ok(display.includes("Confirm booking"));
  assert.equal(
    confirmed,
    0,
    "selecting and quoting cannot consume the certificate",
  );
  await run.submit();
  assert.equal(confirmed, 1);
  assert.equal(square, 0);
  assert.ok(JSON.stringify(run.root.toJSON()).includes("Booking Confirmed"));
});
test("rejected gift entry retains normal payment confirmation requirements", async (t) => {
  let discounted = 0,
    paid = 0;
  const run = await mount(t, {
    emptySession: true,
    session: giftSession(),
    transport: {
      quote: async () => ({ accepted: false, error_code: "GIFT_UNAVAILABLE" }),
      createDiscounted: async () => {
        discounted++;
        throw Error("Invalid gift");
      },
      create: async () => {
        paid++;
        throw Error("Payment required");
      },
    },
  });
  await select(run);
  assert.ok(JSON.stringify(run.root.toJSON()).includes("Continue to payment"));
  await run.submit();
  assert.equal(discounted, 0);
  assert.equal(paid, 1);
});
