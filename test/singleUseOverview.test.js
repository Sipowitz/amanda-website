import test from "node:test";
import assert from "node:assert/strict";
import {
  reservedSingleUseCodes,
  singleUseStatus,
  matchesSingleUse,
  validityDate,
} from "../src/components/admin/singleUseDisplay.js";
test("effective statuses preserve database Chicago validity decisions and lock reserved and redeemed codes", () => {
  const reserved = reservedSingleUseCodes(
    [
      { booking_id: "a", discount_code_snapshot: "WAIT" },
      { booking_id: "b", discount_code_snapshot: "FREE" },
    ],
    [
      { booking_id: "a", attempt_status: "unknown" },
      { booking_id: "b", attempt_status: "reserved" },
    ],
  );
  assert.deepEqual([...reserved], ["WAIT"]);
  assert.equal(
    singleUseStatus({ code: "WAIT", status: "Available" }, reserved),
    "Reserved",
  );
  assert.equal(
    singleUseStatus({ code: "WAIT", status: "Redeemed" }, reserved),
    "Redeemed",
  );
  for (const status of ["Available", "Scheduled", "Expired", "Disabled"])
    assert.equal(singleUseStatus({ code: "FREE", status }, reserved), status);
  assert.equal(validityDate("2026-03-08", "None"), "Mar 8, 2026");
  assert.equal(validityDate(null, "No expiry"), "No expiry");
});
test("search matches codes and eligible service names, including all-service codes", () => {
  const services = [
    { id: "a", name: "Private Reading" },
    { id: "b", name: "Voice Memo" },
  ];
  const code = { code: "ONE", scope: "selected", selected_service_ids: ["a"] };
  assert.ok(matchesSingleUse(code, services, " one "));
  assert.ok(matchesSingleUse(code, services, "PRIVATE"));
  assert.equal(matchesSingleUse(code, services, "Voice"), false);
  assert.ok(matchesSingleUse({ ...code, scope: "all" }, services, "voice"));
});
