import { useState } from "react";
import { supabase } from "../../../lib/supabase";
import { GiftField } from "./IssueGiftForm";
export default function GiftManagement({
  certificate,
  services,
  busy,
  act,
  rpc,
  confirm,
}) {
  const [action, setAction] = useState("revoke"),
    [slots, setSlots] = useState(null);
  const c = certificate;
  const detailsClass =
    "rounded-xl border border-[#d9ded5] bg-[#f7f8f3] p-4 sm:p-5";
  return (
    <div className="mt-6 grid gap-3 border-t border-[#e1e5dc] pt-5">
      <button
        type="button"
        className="admin-button-secondary w-fit"
        disabled={busy}
        onClick={() => act(async () => {
          const label = c.is_test ? "Remove test status" : "Mark as test";
          if (!(await confirm({
            title: label,
            message: c.is_test
              ? "Include this purchase and its linked replacements in Stats again, and remove test status from their redemption bookings. Payment history and certificate validity stay unchanged."
              : "Exclude this purchase and its linked replacements from Stats, and mark their redemption bookings as tests. Payment history and certificate validity stay unchanged.",
            confirmText: label,
          }))) return false;
          await rpc("set_gift_test_classification", {
            p_certificate_id: c.id,
            p_is_test: !c.is_test,
          });
        }, c.is_test ? "Test status removed." : "Certificate marked as test.")}
      >
        {c.is_test ? "Remove test status" : "Mark as test"}
      </button>
      {c.booking_id && (
        <details
          className={detailsClass}
          onToggle={(e) => {
            if (e.currentTarget.open && slots === null)
              act(async () => {
                const { data, error } = await supabase
                  .from("availability_slots")
                  .select("id,starts_at")
                  .eq("is_available", true)
                  .gte(
                    "starts_at",
                    new Date(Date.now() + 86400000).toISOString(),
                  )
                  .order("starts_at");
                if (error) throw error;
                setSlots(data);
              });
          }}
        >
          <summary className="cursor-pointer text-sm font-semibold text-[#36513c] focus-visible:outline focus-visible:outline-2">
            Reschedule appointment
          </summary>
          <form
            className="mt-5 grid max-w-2xl gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              act(async () => {
                if (
                  !(await confirm({
                    title: "Reschedule appointment",
                    message:
                      "Move this booking to the selected appointment? Its certificate redemption will be preserved.",
                    confirmText: "Reschedule",
                  }))
                )
                  return false;
                await rpc("reschedule_gift_booking", {
                  p_cert: c.id,
                  p_slot: f.get("slot"),
                  p_reason: f.get("reason"),
                });
              }, "Appointment rescheduled.");
            }}
          >
            <p className="text-sm text-[#5c645c]">
              Available for confirmed appointment bookings. The certificate
              stays redeemed.
            </p>
            <GiftField label="New appointment (required)">
              <select
                className="admin-select w-full"
                name="slot"
                required
                defaultValue=""
              >
                <option value="" disabled>
                  {slots === null
                    ? "Loading appointments…"
                    : slots.length
                      ? "Choose an appointment"
                      : "No appointments available"}
                </option>
                {slots?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {new Date(s.starts_at).toLocaleString()}
                  </option>
                ))}
              </select>
            </GiftField>
            <GiftField label="Reason (required)">
              <textarea
                className="admin-textarea w-full"
                name="reason"
                rows={2}
                required
              />
            </GiftField>
            <button
              className="admin-button w-fit"
              disabled={busy || !slots?.length}
            >
              {busy ? "Saving…" : "Reschedule appointment"}
            </button>
            <button
              type="button"
              className="admin-button-secondary w-fit"
              disabled={busy}
              onClick={(e) => {
                e.currentTarget.closest("details").open = false;
              }}
            >
              Cancel
            </button>
          </form>
        </details>
      )}
      <details className={detailsClass}>
        <summary className="cursor-pointer text-sm font-semibold text-[#36513c] focus-visible:outline focus-visible:outline-2">
          Manage certificate
        </summary>
        <form
          className="mt-5 grid max-w-2xl gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(e.currentTarget));
            act(async () => {
              if (
                !(await confirm({
                  title: "Confirm certificate action",
                  message: `Apply this action to ${c.code}? ${action === "replace" ? "The original certificate will be revoked. Redeemed bookings must be cancelled before replacement." : action === "refund" ? "Record only a refund already paid externally." : "This changes whether the certificate can be used."}`,
                  confirmText: "Confirm action",
                }))
              )
                return false;
              await rpc("manage_gift", {
                p_id: c.id,
                p_action: action,
                p_reason: f.reason,
                p_service: action === "replace" ? f.service : null,
                p_refund:
                  action === "refund"
                    ? Math.round(Number(f.amount) * 100)
                    : null,
              });
            }, "Certificate updated.");
          }}
        >
          <GiftField label="Action">
            <select
              className="admin-select w-full"
              value={action}
              onChange={(e) => setAction(e.target.value)}
            >
              <option value="revoke">Revoke certificate</option>
              <option value="replace">Issue replacement certificate</option>
              {c.state === "blocked" && (
                <option value="release">
                  Resolve review and allow redemption
                </option>
              )}
              {c.payment_method !== "square" && (
                <option value="refund">Record external refund</option>
              )}
            </select>
          </GiftField>
          {action === "replace" && (
            <>
              <p className="text-sm text-[#5c645c]">
                Replacement records remain linked to the original certificate
                and do not add revenue.
              </p>
              <GiftField label="Replacement service (required)">
                <select
                  className="admin-select w-full"
                  required
                  name="service"
                  defaultValue=""
                >
                  <option value="" disabled>
                    Choose a service
                  </option>
                  {services
                    .filter((s) => s.active)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </GiftField>
            </>
          )}
          {action === "refund" && (
            <>
              <p className="text-sm text-[#5c645c]">
                Record an external refund already completed. This does not send
                payment.
              </p>
              <GiftField label="Refund amount in USD (required)">
                <input
                  className="admin-input w-full sm:max-w-xs"
                  name="amount"
                  type="number"
                  min=".01"
                  step=".01"
                  required
                />
              </GiftField>
            </>
          )}
          <GiftField label="Reason (required)">
            <textarea
              className="admin-textarea w-full"
              name="reason"
              rows={3}
              required
            />
          </GiftField>
          <button
            disabled={busy}
            className={
              (action === "revoke" ? "admin-button-danger" : "admin-button") +
              " w-fit"
            }
          >
            {busy ? "Saving…" : "Apply action"}
          </button>
          <button
            type="button"
            className="admin-button-secondary w-fit"
            disabled={busy}
            onClick={(e) => {
              e.currentTarget.closest("details").open = false;
            }}
          >
            Cancel
          </button>
        </form>
      </details>
    </div>
  );
}
