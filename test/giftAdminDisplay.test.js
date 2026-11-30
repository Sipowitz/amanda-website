import test from "node:test";
import assert from "node:assert/strict";
import {
  giftStatus,
  changeIssuePayment,
} from "../src/components/admin/gifts/giftDisplay.js";
test("redemption booking takes precedence over active state", () => {
  assert.equal(
    giftStatus({ state: "active", booking_id: "booking" }),
    "redeemed",
  );
  assert.equal(
    giftStatus({ state: "revoked", booking_id: "booking" }),
    "redeemed",
  );
  assert.equal(giftStatus({ state: "blocked" }), "blocked");
});
test("manual payment defaults follow service price until edited; complimentary always submits zero", () => {
  const original = {
    service: "a",
    method: "cash",
    amount: "20.00",
    amountEdited: false,
  };
  const priced = changeIssuePayment(original, { service: "b" }, 8500);
  assert.equal(priced.amount, "85.00");
  const edited = changeIssuePayment(priced, { amount: "50.00" }, 8500);
  assert.equal(
    changeIssuePayment(edited, { service: "c" }, 9900).amount,
    "50.00",
  );
  const free = changeIssuePayment(edited, { method: "complimentary" }, 8500);
  assert.equal(free.amount, "0.00");
  assert.equal(
    changeIssuePayment(free, { amount: "100" }, 8500).amount,
    "0.00",
  );
  assert.equal(
    changeIssuePayment(free, { method: "cash" }, 8500).amount,
    "50.00",
  );
});
