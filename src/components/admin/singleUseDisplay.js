export const singleUseStatuses = [
  "Available",
  "Scheduled",
  "Reserved",
  "Redeemed",
  "Expired",
  "Disabled",
];
export function reservedSingleUseCodes(pricing, states) {
  const pending = new Set(
    states
      .filter((s) => ["processing", "unknown"].includes(s.attempt_status))
      .map((s) => s.booking_id),
  );
  return new Set(
    pricing
      .filter((p) => pending.has(p.booking_id) && p.discount_code_snapshot)
      .map((p) => p.discount_code_snapshot),
  );
}
export function singleUseStatus(code, reserved) {
  if (code.redeemed_at || code.status === "Redeemed") return "Redeemed";
  if (reserved.has(code.code)) return "Reserved";
  // The database computes enabled and inclusive validity dates in America/Chicago.
  return code.status;
}
export function eligibleServiceNames(code, services) {
  return (
    code.scope === "all"
      ? services
      : services.filter((s) => code.selected_service_ids?.includes(s.id))
  )
    .map((s) => s.name)
    .join(", ");
}
export function matchesSingleUse(code, services, query) {
  return [
    code.code,
    code.scope === "all" ? "All eligible services" : "",
    eligibleServiceNames(code, services),
  ]
    .join(" ")
    .toLowerCase()
    .includes(query.trim().toLowerCase());
}
export function validityDate(value, fallback) {
  return value
    ? new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "America/Chicago",
      }).format(new Date(value + "T12:00:00-06:00"))
    : fallback;
}
