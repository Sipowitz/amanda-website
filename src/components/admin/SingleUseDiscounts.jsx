import { useEffect, useState } from "react";
import { getAdminSingleUseCodes, saveAdminSingleUseCode } from "../../services/adminService";
import AdminCard from "./AdminCard";

const blank = { code: "", percentage: 100, scope: "all", services: [], from: "", until: "", note: "", enabled: true };

export default function SingleUseDiscounts({ services }) {
  const [codes, setCodes] = useState([]);
  const [form, setForm] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    setCodes(await getAdminSingleUseCodes());
  }
  useEffect(() => {
    let active = true;
    getAdminSingleUseCodes().then((items) => { if (active) setCodes(items); }).catch(() => { if (active) setError("Unable to load single-use codes."); });
    return () => { active = false; };
  }, []);
  function edit(code) {
    setEditing(code.id);
    setForm({ code: code.code, percentage: code.percentage_off, scope: code.scope, services: code.selected_service_ids || [], from: code.valid_from || "", until: code.valid_until || "", note: code.internal_note || "", enabled: code.enabled });
    setError("");
  }
  function change(key, value) { setForm((current) => ({ ...current, [key]: value })); }
  async function save(event) {
    event.preventDefault();
    if (!Number.isInteger(Number(form.percentage)) || Number(form.percentage) < 1 || Number(form.percentage) > 100) return setError("Enter a whole percentage from 1 to 100.");
    if (form.from && form.until && form.from > form.until) return setError("Valid until must be on or after valid from.");
    if (form.scope === "selected" && !form.services.length) return setError("Choose at least one service.");
    setBusy(true); setError("");
    try {
      await saveAdminSingleUseCode({ p_id: editing, p_code: form.code || null, p_percentage: Number(form.percentage), p_scope: form.scope, p_service_ids: form.scope === "all" ? [] : form.services, p_enabled: form.enabled, p_valid_from: form.from || null, p_valid_until: form.until || null, p_note: form.note || null });
      await load(); setForm(null);
    } catch (failure) { setError(failure.message || "Unable to save the code."); } finally { setBusy(false); }
  }
  return <div className="flex flex-col gap-4">
    <div><button className="admin-button" type="button" onClick={() => { setEditing(null); setForm({ ...blank }); setError(""); }}>Create single-use code</button></div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {form && <AdminCard className="p-5"><form onSubmit={save} className="flex flex-col gap-4">
      <h2 className="font-serif text-2xl">{editing ? `Edit ${form.code}` : "New single-use code"}</h2>
      <label>Code (leave blank to generate)<input className="admin-input block" value={form.code} readOnly={!!editing} maxLength={32} onChange={(e) => change("code", e.target.value.toUpperCase())} /></label>
      <label>Percentage off<input className="admin-input block" type="number" min="1" max="100" value={form.percentage} onChange={(e) => change("percentage", e.target.value)} /></label>
      <fieldset><legend>Eligible services</legend><label><input type="radio" checked={form.scope === "all"} onChange={() => change("scope", "all")} /> All eligible services</label>{" "}<label><input type="radio" checked={form.scope === "selected"} onChange={() => change("scope", "selected")} /> Selected services</label>
        {form.scope === "selected" && services.map((s) => <label className="block" key={s.id}><input type="checkbox" checked={form.services.includes(s.id)} onChange={() => change("services", form.services.includes(s.id) ? form.services.filter((id) => id !== s.id) : [...form.services, s.id])} /> {s.name}</label>)}
      </fieldset>
      <label>Valid from (optional)<input className="admin-input block" type="date" value={form.from} onChange={(e) => change("from", e.target.value)} /></label>
      <label>Valid until (optional)<input className="admin-input block" type="date" value={form.until} onChange={(e) => change("until", e.target.value)} /></label>
      <p className="text-sm">Dates use America/Chicago time and apply when the booking is completed.</p>
      <label>Internal note (optional)<textarea className="admin-input block" value={form.note} onChange={(e) => change("note", e.target.value)} /></label>
      <label><input type="checkbox" checked={form.enabled} onChange={(e) => change("enabled", e.target.checked)} /> Enabled</label>
      <div className="flex gap-3"><button className="admin-button" disabled={busy}>Save</button><button type="button" className="admin-button-secondary" onClick={() => setForm(null)}>Cancel</button></div>
    </form></AdminCard>}
    {codes.map((code) => <AdminCard key={code.id} className="p-5"><div className="flex flex-wrap items-center justify-between gap-4"><div><h2 className="font-serif text-2xl">{code.code} <span className="text-sm">{code.status}</span></h2><p>{code.percentage_off}% off · {code.scope === "all" ? "All eligible services" : (code.selected_service_ids || []).map((id) => services.find((s) => s.id === id)?.name || "Unavailable service").join(", ")}</p><p>Valid {code.valid_from || "immediately"} through {code.valid_until || "no expiry"}</p>{code.internal_note && <p>Note: {code.internal_note}</p>}{code.redeemed_at && <p>Redeemed {new Date(code.redeemed_at).toLocaleString()} · Booking <a className="underline" href="/admin/bookings">{code.booking_id}</a></p>}</div><div className="flex gap-2"><button type="button" className="admin-button-secondary" onClick={async () => { try { await navigator.clipboard.writeText(code.code); } catch { setError("Could not copy; select the code to copy it."); } }}>Copy code</button>{code.status !== "Redeemed" && <button type="button" className="admin-button-secondary" onClick={() => edit(code)}>Edit</button>}</div></div></AdminCard>)}
    {!codes.length && <p>No single-use codes have been created.</p>}
  </div>;
}
