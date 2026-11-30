import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  getAdminSingleUseCodes,
  saveAdminSingleUseCode,
  getAdminBookingPricing,
  getAdminServices,
} from "../../services/adminService";
import { supabase } from "../../lib/supabase";
import { useToast } from "../../contexts/ToastContext";
import AdminCard from "./AdminCard";
import { getServiceGroups } from "../services/serviceGroups";
import {
  singleUseStatuses,
  reservedSingleUseCodes,
  singleUseStatus,
  matchesSingleUse,
  eligibleServiceNames,
  validityDate,
} from "./singleUseDisplay";
const blank = {
  code: "",
  percentage: 100,
  scope: "all",
  services: [],
  from: "",
  until: "",
  note: "",
  enabled: true,
};
const labelClass = "grid min-w-0 gap-2 text-sm font-medium text-[#344034]";
const badgeColors = {
  Available: "border-[#c5dac4] bg-[#e7f2e7] text-[#2f6b38]",
  Redeemed: "border-[#cbd9e5] bg-[#edf3f8] text-[#3c586c]",
  Scheduled: "border-[#e8d9ac] bg-[#fbf3d9] text-[#775c21]",
  Reserved: "border-[#e8d9ac] bg-[#fbf3d9] text-[#775c21]",
  Expired: "border-[#d8ddd4] bg-[#f2f3ef] text-[#5c645c]",
  Disabled: "border-[#efcccc] bg-[#f8e7e7] text-[#9a3a3a]",
};
export default function SingleUseDiscounts({ services }) {
  const [catalogue, setCatalogue] = useState([]);
  const [codes, setCodes] = useState([]),
    [reserved, setReserved] = useState(new Set()),
    [form, setForm] = useState(null),
    [editing, setEditing] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("All statuses");
  const lock = useRef(false),
    toast = useToast();
  async function fetchOverview() {
    const [items, pricing, states, catalogue] = await Promise.all([
      getAdminSingleUseCodes(),
      getAdminBookingPricing(),
      supabase.rpc("get_admin_direct_payment_states"),
      getAdminServices(),
    ]);
    if (states.error) throw states.error;
    return {
      catalogue,
      items,
      reserved: reservedSingleUseCodes(pricing, states.data || []),
    };
  }
  async function load() {
    const result = await fetchOverview();
    setCodes(result.items);
    setCatalogue(result.catalogue);
    setReserved(result.reserved);
    setLoaded(true);
  }
  useEffect(() => {
    let active = true;
    const refresh = () =>
      fetchOverview()
        .then((result) => {
          if (active) {
            setCodes(result.items);
            setCatalogue(result.catalogue);
            setReserved(result.reserved);
            setLoaded(true);
          }
        })
        .catch(() => {
          if (active) setError("Unable to load single-use codes.");
        });
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  function edit(code) {
    setEditing(code.id);
    setForm({
      code: code.code,
      percentage: code.percentage_off,
      scope: code.scope,
      services: code.selected_service_ids || [],
      from: code.valid_from || "",
      until: code.valid_until || "",
      note: code.internal_note || "",
      enabled: code.enabled,
    });
    setError("");
  }
  function change(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }
  async function toggle(code) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await saveAdminSingleUseCode({
        p_id: code.id,
        p_code: code.code,
        p_percentage: code.percentage_off,
        p_scope: code.scope,
        p_service_ids: code.selected_service_ids || [],
        p_enabled: !code.enabled,
        p_valid_from: code.valid_from,
        p_valid_until: code.valid_until,
        p_note: code.internal_note,
      });
      toast.success(code.enabled ? "Code disabled." : "Code enabled.");
      await load();
    } catch (failure) {
      setError(failure.message || "Unable to update code.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function save(event) {
    event.preventDefault();
    if (
      !Number.isInteger(Number(form.percentage)) ||
      Number(form.percentage) < 1 ||
      Number(form.percentage) > 100
    )
      return setError("Enter a whole percentage from 1 to 100.");
    if (form.from && form.until && form.from > form.until)
      return setError("Valid until must be on or after valid from.");
    if (form.scope === "selected" && !form.services.length)
      return setError("Choose at least one service.");
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await saveAdminSingleUseCode({
        p_id: editing,
        p_code: form.code || null,
        p_percentage: Number(form.percentage),
        p_scope: form.scope,
        p_service_ids: form.scope === "all" ? [] : form.services,
        p_enabled: form.enabled,
        p_valid_from: form.from || null,
        p_valid_until: form.until || null,
        p_note: form.note || null,
      });
      setForm(null);
      toast.success(editing ? "Code updated." : "Single-use code created.");
      await load();
    } catch (failure) {
      setError(failure.message || "Unable to save the code.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const shown = codes.filter(
    (code) =>
      (filter === "All statuses" ||
        singleUseStatus(code, reserved) === filter) &&
      matchesSingleUse(
        code,
        code.scope === "all" ? services : catalogue,
        query,
      ),
  );
  return (
    <div className="grid gap-6">
      {loaded && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {["Available", "Redeemed", "Scheduled", "Expired"].map((status) => (
            <AdminCard key={status} className="p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#5c645c]">
                {status} codes
              </p>
              <p className="mt-3 font-serif text-3xl text-[#273128]">
                {
                  codes.filter(
                    (code) => singleUseStatus(code, reserved) === status,
                  ).length
                }
              </p>
            </AdminCard>
          ))}
        </div>
      )}
      <div>
        <button
          className="admin-button"
          type="button"
          disabled={busy}
          onClick={() => {
            setEditing(null);
            setForm({ ...blank });
            setError("");
          }}
        >
          Create Single-Use Code
        </button>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-[#efcccc] bg-[#f8e7e7] p-4 text-sm text-[#9a3a3a]"
        >
          {error}
        </p>
      )}
      {form && (
        <AdminCard className="p-5 sm:p-8">
          <form onSubmit={save} className="grid max-w-3xl gap-7">
            <h2 className="font-serif text-2xl text-[#273128]">
              {editing ? `Edit ${form.code}` : "New single-use code"}
            </h2>
            <fieldset
              disabled={busy}
              className="grid gap-7 disabled:opacity-60"
            >
              <section>
                <h3 className="mb-4 font-serif text-xl text-[#273128]">
                  Code details
                </h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className={labelClass}>
                    Code (optional)
                    <input
                      className="admin-input w-full"
                      value={form.code}
                      readOnly={!!editing}
                      maxLength={32}
                      onChange={(e) =>
                        change("code", e.target.value.toUpperCase())
                      }
                    />
                  </label>
                  <label className={labelClass}>
                    Discount percentage (required)
                    <input
                      className="admin-input w-full"
                      type="number"
                      min="1"
                      max="100"
                      step="1"
                      required
                      value={form.percentage}
                      onChange={(e) => change("percentage", e.target.value)}
                    />
                  </label>
                </div>
                <p className="mt-3 text-sm text-[#5c645c]">
                  Leave the code blank to generate a unique code automatically.
                  Existing code text cannot be changed.
                </p>
              </section>
              <section>
                <h3 className="mb-4 font-serif text-xl text-[#273128]">
                  Eligible services
                </h3>
                <div className="flex flex-wrap gap-4 text-sm text-[#344034]">
                  <label className="flex items-center gap-2">
                    <input
                      className="admin-checkbox"
                      type="radio"
                      name="scope"
                      checked={form.scope === "all"}
                      onChange={() => change("scope", "all")}
                    />
                    All eligible services
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      className="admin-checkbox"
                      type="radio"
                      name="scope"
                      checked={form.scope === "selected"}
                      onChange={() => change("scope", "selected")}
                    />
                    Selected services
                  </label>
                </div>
                {form.scope === "selected" && (
                  <div className="mt-5 grid gap-5 rounded-xl border border-[#d9ded5] bg-[#f7f8f3] p-4">
                    {getServiceGroups(services).map((group) => (
                      <fieldset key={group.id}>
                        <legend className="mb-3 font-serif text-lg text-[#273128]">
                          {group.title}
                        </legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {group.services.map((service) => (
                            <label
                              key={service.id}
                              className="flex items-start gap-3 text-sm text-[#344034]"
                            >
                              <input
                                className="admin-checkbox mt-0.5 shrink-0"
                                type="checkbox"
                                checked={form.services.includes(service.id)}
                                onChange={() =>
                                  change(
                                    "services",
                                    form.services.includes(service.id)
                                      ? form.services.filter(
                                          (id) => id !== service.id,
                                        )
                                      : [...form.services, service.id],
                                  )
                                }
                              />
                              {service.name}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ))}
                    <p className="text-sm text-[#5c645c]">
                      {form.services.length} selected
                    </p>
                  </div>
                )}
              </section>
              <section>
                <h3 className="mb-4 font-serif text-xl text-[#273128]">
                  Validity period
                </h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className={labelClass}>
                    Valid from (optional)
                    <input
                      className="admin-input w-full"
                      type="date"
                      value={form.from}
                      onChange={(e) => change("from", e.target.value)}
                    />
                  </label>
                  <label className={labelClass}>
                    Valid until (optional)
                    <input
                      className="admin-input w-full"
                      type="date"
                      value={form.until}
                      onChange={(e) => change("until", e.target.value)}
                    />
                  </label>
                </div>
                <p className="mt-3 text-sm leading-6 text-[#5c645c]">
                  Dates use America/Chicago time. A future start date prevents
                  redemption until that date. The end date is inclusive. Leaving
                  dates blank means no start restriction or expiry. Validity is
                  rechecked when confirming a booking or submitting payment.
                </p>
              </section>
              <label className={labelClass}>
                Internal note (optional)
                <textarea
                  className="admin-textarea w-full"
                  rows={3}
                  value={form.note}
                  onChange={(e) => change("note", e.target.value)}
                />
              </label>
              <label className="flex items-center gap-3 text-sm font-medium text-[#344034]">
                <input
                  className="admin-checkbox"
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => change("enabled", e.target.checked)}
                />
                Enabled
              </label>
            </fieldset>
            <div className="flex flex-wrap gap-3">
              <button className="admin-button" disabled={busy}>
                {busy ? "Saving…" : editing ? "Save Changes" : "Create Code"}
              </button>
              <button
                type="button"
                className="admin-button-secondary"
                disabled={busy}
                onClick={() => setForm(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        </AdminCard>
      )}
      <AdminCard className="p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <label className={labelClass + " flex-1"}>
            Search single-use codes
            <input
              className="admin-input w-full"
              placeholder="Code or eligible service"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label className={labelClass}>
            Status
            <select
              className="admin-select w-full sm:w-48"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              {["All statuses", ...singleUseStatuses].map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
        </div>
      </AdminCard>
      {!loaded && (
        <p role="status" className="text-sm text-[#5c645c]">
          Loading single-use codes…
        </p>
      )}
      {shown.map((code) => {
        const status = singleUseStatus(code, reserved),
          locked = ["Redeemed", "Reserved"].includes(status);
        return (
          <AdminCard key={code.id} className="p-5 sm:p-7">
            <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
              <div>
                <h2 className="break-all font-mono text-xl font-semibold text-[#36513c]">
                  {code.code}
                </h2>
                <p className="mt-2 font-serif text-2xl text-[#273128]">
                  {code.percentage_off}% off
                </p>
              </div>
              <span
                className={
                  "rounded-full border px-3 py-1 text-xs font-semibold " +
                  badgeColors[status]
                }
              >
                {status}
              </span>
            </div>
            <dl className="mt-6 grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold uppercase tracking-wide text-[#687169]">
                  Eligible services
                </dt>
                <dd className="mt-1 text-[#273128]">
                  {code.scope === "all"
                    ? "All eligible services"
                    : eligibleServiceNames(
                        code,
                        code.scope === "all" ? services : catalogue,
                      ) || "Previously selected service unavailable"}
                  {code.scope === "all" && (
                    <p className="mt-1 text-[#5c645c]">
                      {eligibleServiceNames(
                        code,
                        code.scope === "all" ? services : catalogue,
                      )}
                    </p>
                  )}
                </dd>
              </div>
              {[
                ["Valid from", validityDate(code.valid_from, "No start date")],
                ["Valid until", validityDate(code.valid_until, "No expiry")],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#687169]">
                    {label}
                  </dt>
                  <dd className="mt-1 text-[#273128]">{value}</dd>
                </div>
              ))}
              {code.redeemed_at && (
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#687169]">
                    Redeemed (America/Chicago)
                  </dt>
                  <dd className="mt-1 text-[#273128]">
                    {new Intl.DateTimeFormat("en-US", {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone: "America/Chicago",
                    }).format(new Date(code.redeemed_at))}
                  </dd>
                </div>
              )}
            </dl>
            {code.internal_note && (
              <p className="mt-4 whitespace-pre-wrap text-sm text-[#5c645c]">
                Internal note: {code.internal_note}
              </p>
            )}
            {status === "Reserved" && (
              <p className="mt-4 text-sm text-[#775c21]">
                Payment verification is in progress. Editing is unavailable
                until the payment outcome resolves.
              </p>
            )}
            {code.booking_id && (
              <Link
                className="admin-button-secondary mt-5 inline-flex !text-[#3d5142]"
                to={"/admin/bookings?booking=" + code.booking_id}
              >
                View redemption booking
              </Link>
            )}
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                className="admin-button-secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(code.code);
                    toast.success("Code copied.");
                  } catch {
                    setError("Could not copy; select the code to copy it.");
                  }
                }}
              >
                Copy Code
              </button>
              {!locked && (
                <>
                  <button
                    type="button"
                    className="admin-button-secondary"
                    disabled={busy}
                    onClick={() => edit(code)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="admin-button-secondary"
                    disabled={busy}
                    onClick={() => toggle(code)}
                  >
                    {busy ? "Saving…" : code.enabled ? "Disable" : "Enable"}
                  </button>
                </>
              )}
            </div>
          </AdminCard>
        );
      })}
      {loaded && !shown.length && (
        <p className="text-sm text-[#5c645c]">
          {codes.length
            ? "No codes match your search."
            : "No single-use codes have been created."}
        </p>
      )}
    </div>
  );
}
