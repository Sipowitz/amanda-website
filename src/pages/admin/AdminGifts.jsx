import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { getAdminServices } from "../../services/adminService";
import AdminCard from "../../components/admin/AdminCard";
import AdminHeader from "../../components/admin/AdminHeader";
import IssueGiftForm from "../../components/admin/gifts/IssueGiftForm";
import GiftManagement from "../../components/admin/gifts/GiftManagement";
import {
  giftStatus,
  statusLabels,
  paymentMethods,
  money,
} from "../../components/admin/gifts/giftDisplay";
import { getServiceGroups } from "../../components/services/serviceGroups";
import { useConfirm } from "../../contexts/ConfirmContext";
import { useToast } from "../../contexts/ToastContext";
import { useAdminAuth } from "../../contexts/AdminAuthContext";
async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}
const badge = "inline-flex rounded-full border px-3 py-1 text-xs font-semibold";
const badgeColors = {
  active: "border-[#c5dac4] bg-[#e7f2e7] text-[#2f6b38]",
  redeemed: "border-[#cbd9e5] bg-[#edf3f8] text-[#3c586c]",
  revoked: "border-[#efcccc] bg-[#f8e7e7] text-[#9a3a3a]",
  blocked: "border-[#e8d9ac] bg-[#fbf3d9] text-[#775c21]",
};
export default function AdminGifts() {
  const [data, setData] = useState(null),
    [services, setServices] = useState([]),
    [tab, setTab] = useState("Certificates"),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [issue, setIssue] = useState(false);
  const lock = useRef(false),
    requestId = useRef(crypto.randomUUID());
  const confirm = useConfirm(),
    toast = useToast(),
    { logout } = useAdminAuth();
  async function load() {
    const [gifts, catalogue] = await Promise.all([
      rpc("admin_gifts"),
      getAdminServices(),
    ]);
    const settings = new Map(gifts.services.map((s) => [s.id, s]));
    setServices(
      catalogue
        .filter((s) => settings.has(s.id))
        .map((s) => ({ ...s, ...settings.get(s.id) })),
    );
    setData(gifts);
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  async function act(fn, success) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if ((await fn()) === false) return;
      if (success) toast.success(success);
      await load();
    } catch (e) {
      setError(e.message || "Unable to complete this action.");
      toast.error(e.message || "Unable to complete this action.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const certificates = data?.certificates || [];
  const shown = certificates.filter(
    (c) =>
      (filter === "all" || filter === giftStatus(c)) &&
      [
        c.code,
        c.service_name_snapshot,
        c.purchaser_name,
        c.purchaser_email,
        c.recipient_name,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  async function download(c) {
    const { data: pdf, error } = await supabase.functions.invoke("gift-pdf", {
      body: { id: c.id },
    });
    if (error) throw error;
    const url = URL.createObjectURL(pdf);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gift-certificate.pdf";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="grid gap-7">
      <AdminHeader
        title="Gift Certificates"
        subtitle="Gifts & readings"
        description="Manage certificates, purchases and delivery, or choose which readings are available as gifts."
        onLogout={logout}
      />
      <nav aria-label="Gift certificate sections" className="flex gap-2">
        {["Certificates", "Settings"].map((name) => (
          <button
            key={name}
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
            className={tab === name ? "admin-button" : "admin-button-secondary"}
          >
            {name}
          </button>
        ))}
      </nav>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-[#efcccc] bg-[#f8e7e7] p-4 text-sm text-[#9a3a3a]"
        >
          {error}
        </p>
      )}
      {!data && (
        <p role="status" className="text-sm text-[#5c645c]">
          Loading gift certificates…
        </p>
      )}
      {tab === "Settings" ? (
        <>
          <p className="max-w-3xl text-sm leading-6 text-[#5c645c]">
            Choose which readings can be purchased as gifts. Disabling new sales
            does not invalidate existing certificates. Inactive services are
            unavailable for new purchases even when gift sales are enabled.
          </p>
          {getServiceGroups(services).map((group) => (
            <section key={group.id}>
              <h2 className="mb-4 font-serif text-2xl text-[#273128]">
                {group.title}
              </h2>
              <div className="grid gap-4 lg:grid-cols-2">
                {group.services.map((s) => (
                  <AdminCard key={s.id} className="p-5 sm:p-6">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-serif text-xl text-[#273128]">
                          {s.name}
                        </h3>
                        <p className="mt-2 text-sm text-[#5c645c]">
                          {money(s.price_amount)}
                        </p>
                      </div>
                      <span
                        className={
                          badge +
                          " " +
                          badgeColors[
                            s.enabled && s.active ? "active" : "blocked"
                          ]
                        }
                      >
                        {!s.active
                          ? "Inactive"
                          : s.enabled
                            ? "Enabled"
                            : "Disabled"}
                      </span>
                    </div>
                    <label className="mt-5 flex items-center gap-3 text-sm font-medium text-[#344034]">
                      <input
                        className="admin-checkbox shrink-0"
                        type="checkbox"
                        checked={s.enabled}
                        disabled={busy}
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          act(
                            () =>
                              rpc("set_gift_sales", {
                                p_service: s.id,
                                p_enabled: enabled,
                              }),
                            `Gift sales ${enabled ? "enabled" : "disabled"} for ${s.name}.`,
                          );
                        }}
                      />
                      Enable gift certificate purchases
                    </label>
                    <p className="mt-3 text-sm text-[#5c645c]">
                      {!s.active
                        ? "This service is inactive. Reactivating it is required before new gift purchases."
                        : s.enabled
                          ? "Available for new gift certificate purchases."
                          : "Unavailable for new gift certificate purchases."}
                    </p>
                  </AdminCard>
                ))}
              </div>
            </section>
          ))}
          {busy && (
            <p role="status" className="text-sm text-[#5c645c]">
              Saving settings…
            </p>
          )}
        </>
      ) : (
        <>
          {data && (
            <div className="grid gap-4 sm:grid-cols-3">
              {[
                [
                  "Available certificates",
                  certificates.filter((c) => giftStatus(c) === "active").length,
                ],
                [
                  "Redeemed certificates",
                  certificates.filter((c) => giftStatus(c) === "redeemed")
                    .length,
                ],
                [
                  "Total certificate sales",
                  money(
                    certificates.reduce(
                      (sum, c) => sum + Number(c.amount || 0),
                      0,
                    ),
                  ),
                ],
              ].map(([label, value]) => (
                <AdminCard key={label} className="p-5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#5c645c]">
                    {label}
                  </p>
                  <p className="mt-3 font-serif text-3xl text-[#273128]">
                    {value}
                  </p>
                  {label === "Total certificate sales" && (
                    <p className="mt-2 text-xs text-[#687169]">
                      Gross recorded sales before refunds and reversals.
                    </p>
                  )}
                </AdminCard>
              ))}
            </div>
          )}
          <div>
            <button
              className="admin-button"
              disabled={!data || busy || issue}
              onClick={() => setIssue(true)}
            >
              Issue Certificate
            </button>
          </div>
          {issue && (
            <IssueGiftForm
              services={services}
              busy={busy}
              onCancel={() => setIssue(false)}
              onIssue={(fields) =>
                act(async () => {
                  await rpc("issue_manual_gift", {
                    p_request: requestId.current,
                    p_service: fields.service,
                    p_details: fields,
                    p_method: fields.method,
                    p_amount:
                      fields.method === "complimentary"
                        ? 0
                        : Math.round(Number(fields.amount) * 100),
                    p_send: !!fields.send,
                  });
                  setIssue(false);
                  requestId.current = crypto.randomUUID();
                }, "Certificate issued.")
              }
            />
          )}
          <AdminCard className="p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
              <label className="grid flex-1 gap-2 text-sm font-medium text-[#344034]">
                Search certificates
                <input
                  className="admin-input w-full"
                  placeholder="Code, service, purchaser or recipient"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <label className="grid gap-2 text-sm font-medium text-[#344034]">
                Status
                <select
                  className="admin-select w-full sm:w-48"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">All statuses</option>
                  {Object.entries(statusLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </AdminCard>
          {!!data?.exceptions.length && (
            <AdminCard className="p-5">
              <h2 className="font-serif text-xl text-[#775c21]">
                Payment exceptions
              </h2>
              {data.exceptions.map((x) => (
                <p
                  key={x.attempt}
                  className="mt-3 break-words text-sm text-[#775c21]"
                >
                  {x.email} ·{" "}
                  {x.status === "unknown"
                    ? "Payment outcome unknown"
                    : "Payment processing"}
                </p>
              ))}
            </AdminCard>
          )}
          {data && !shown.length && (
            <p className="text-sm text-[#5c645c]">
              No certificates match your search.
            </p>
          )}
          {shown.map((c) => (
            <AdminCard key={c.id} className="p-5 sm:p-7">
              <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
                <div>
                  <h2 className="font-serif text-2xl text-[#273128]">
                    {c.service_name_snapshot}
                  </h2>
                  <p className="mt-2 break-all font-mono text-base font-semibold text-[#48684f]">
                    {c.code}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <span className={badge + " " + badgeColors[giftStatus(c)]}>
                    {statusLabels[giftStatus(c)] || c.state}
                  </span>
                  {c.is_test && (
                    <span className={badge + " border-[#d9c9e8] bg-[#f3ebf9] text-[#71478d]"}>
                      TEST
                    </span>
                  )}
                </div>
              </div>
              <dl className="mt-6 grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                {[
                  ["Purchaser", c.purchaser_name],
                  ["Email", c.purchaser_email],
                  ["Recipient", c.recipient_name || "Not specified"],
                  ["Issued", new Date(c.issued_at).toLocaleDateString()],
                  ["Amount received", money(c.amount)],
                  [
                    "Payment method",
                    paymentMethods[c.payment_method] || c.payment_method,
                  ],
                  [
                    "Email delivery",
                    {
                      sent: "Sent",
                      queued: "Queued",
                      processing: "Sending",
                      failed: "Failed — resend available",
                    }[c.delivery] || "Not requested",
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-[#687169]">
                      {label}
                    </dt>
                    <dd className="mt-1 break-words text-[#273128]">{value}</dd>
                  </div>
                ))}
              </dl>
              {c.booking_id && (
                <Link
                  className="admin-button-secondary mt-5 inline-flex !text-[#3d5142]"
                  to={"/admin/bookings?booking=" + c.booking_id}
                >
                  View redemption booking
                </Link>
              )}
              {c.booking_id && c.state !== "active" && (
                <p className="mt-4 text-sm text-[#775c21]">
                  Certificate lifecycle status{" "}
                  {statusLabels[c.state] || c.state}. The original redemption
                  remains recorded.
                </p>
              )}
              {c.adjustments?.map((a) => (
                <p
                  key={a.object_id + a.state}
                  className="mt-3 text-sm text-[#775c21]"
                >
                  {a.kind === "refund" ? "Refund" : "Dispute"} · {a.state} ·{" "}
                  {money(a.amount_minor)}
                </p>
              ))}
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  className="admin-button-secondary"
                  disabled={busy}
                  onClick={() =>
                    act(
                      () => navigator.clipboard.writeText(c.code),
                      "Certificate code copied.",
                    )
                  }
                >
                  Copy Code
                </button>
                <button
                  className="admin-button-secondary"
                  disabled={busy}
                  onClick={() => act(() => download(c))}
                >
                  Download PDF
                </button>
                <button
                  className="admin-button-secondary"
                  disabled={busy || c.state !== "active"}
                  onClick={() =>
                    act(
                      () => rpc("admin_resend_gift", { p_cert: c.id }),
                      "Certificate email queued for delivery.",
                    )
                  }
                >
                  Resend Email
                </button>
              </div>
              <GiftManagement
                certificate={c}
                services={services}
                busy={busy}
                act={act}
                rpc={rpc}
                confirm={confirm}
              />
            </AdminCard>
          ))}
        </>
      )}
    </section>
  );
}
