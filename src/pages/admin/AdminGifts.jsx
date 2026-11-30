import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}
export default function AdminGifts() {
  const [issueRequest, setIssueRequest] = useState(() => crypto.randomUUID());
  const [tab, T] = useState("Certificates"),
    [data, D] = useState(null),
    [query, Q] = useState(""),
    [filter, F] = useState("all"),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [issue, I] = useState(false);
  async function load() {
    D(await rpc("admin_gifts"));
  }
  useEffect(() => {
    load().catch((e) => E(e.message));
  }, []);
  async function act(fn) {
    if (busy) return;
    B(true);
    E("");
    try {
      await fn();
      await load();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  const [slots, setSlots] = useState([]);
  async function loadSlots() {
    const { data, error } = await supabase
      .from("availability_slots")
      .select("id,starts_at")
      .eq("is_available", true)
      .gte("starts_at", new Date(Date.now() + 86400000).toISOString())
      .order("starts_at");
    if (error) throw error;
    setSlots(data);
  }
  const services = data?.services || [];
  return (
    <section className="grid gap-5">
      <h1 className="font-serif text-4xl">Gift Certificates</h1>
      <nav>
        {["Certificates", "Settings"].map((x) => (
          <button
            key={x}
            className="admin-button-secondary mr-2"
            aria-pressed={tab === x}
            onClick={() => T(x)}
          >
            {x}
          </button>
        ))}
      </nav>
      <p role="alert">{error}</p>
      {tab === "Settings" ? (
        services.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              disabled={busy}
              checked={s.enabled}
              onChange={(e) =>
                act(() =>
                  rpc("set_gift_sales", {
                    p_service: s.id,
                    p_enabled: e.target.checked,
                  }),
                )
              }
            />{" "}
            {s.name}
            {!s.active && " (inactive)"}
          </label>
        ))
      ) : (
        <>
          <button onClick={() => I(!issue)} className="admin-button-secondary">
            Issue certificate
          </button>
          {issue && (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const f = Object.fromEntries(new FormData(e.currentTarget));
                act(async () => {
                  await rpc("issue_manual_gift", {
                    p_request: issueRequest,
                    p_service: f.service,
                    p_details: f,
                    p_method: f.method,
                    p_amount:
                      f.method === "complimentary"
                        ? 0
                        : Math.round(Number(f.amount) * 100),
                    p_send: !!f.send,
                  });
                  I(false);
                  setIssueRequest(crypto.randomUUID());
                });
              }}
            >
              <select name="service" required>
                {services
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
              {[
                ["name", "Purchaser name"],
                ["email", "Purchaser email"],
                ["recipient", "Recipient name"],
                ["message", "Personal message"],
                ["reference", "Payment reference"],
                ["note", "Internal note"],
              ].map(([key, label]) => (
                <label key={key}>
                  {label}{" "}
                  <input
                    name={key}
                    required={["name", "email"].includes(key)}
                    type={key === "email" ? "email" : "text"}
                  />
                </label>
              ))}
              <select name="method">
                {[
                  "paypal",
                  "venmo",
                  "cash_app",
                  "zelle",
                  "cash",
                  "other",
                  "complimentary",
                ].map((x) => (
                  <option key={x} value={x}>
                    {x.replace("_", " ")}
                  </option>
                ))}
              </select>
              <label>
                Actual USD received{" "}
                <input type="number" name="amount" step=".01" min="0" />
              </label>
              <label>
                <input type="checkbox" name="send" defaultChecked /> Email now
              </label>
              <button disabled={busy}>Issue</button>
            </form>
          )}
          <input
            aria-label="Search certificates"
            placeholder="Search by code, name, email or service"
            value={query}
            onChange={(e) => Q(e.target.value)}
          />
          <select
            aria-label="Status"
            value={filter}
            onChange={(e) => F(e.target.value)}
          >
            {["all", "active", "redeemed", "blocked", "revoked"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          {data?.exceptions.map((x) => (
            <p key={x.attempt}>
              Payment {x.status} · {x.email} · {x.attempt}
            </p>
          ))}
          {data?.certificates
            .filter(
              (c) =>
                (filter === "all" ||
                  filter === (c.booking_id ? "redeemed" : c.state)) &&
                [
                  c.code,
                  c.purchaser_email,
                  c.service_name_snapshot,
                  c.purchaser_name,
                  c.recipient_name,
                ]
                  .join(" ")
                  .toLowerCase()
                  .includes(query.toLowerCase()),
            )
            .map((c) => (
              <article className="rounded-xl border p-4" key={c.id}>
                <h2>
                  {c.service_name_snapshot} · {c.code}
                </h2>
                <p>
                  {c.purchaser_name} · {c.purchaser_email}{" "}
                  {c.recipient_name && " · For " + c.recipient_name}
                </p>
                <p>
                  {new Date(c.issued_at).toLocaleDateString()} · $
                  {(c.amount / 100).toFixed(2)} · {c.payment_method} · {c.state}{" "}
                  · Email {c.delivery || "not requested"}
                </p>
                {c.adjustments?.map((a) => (
                  <p key={a.object_id + a.state}>
                    {a.kind} · {a.state} · ${(a.amount_minor / 100).toFixed(2)}
                  </p>
                ))}
                {c.booking_id && (
                  <a href={"/admin/bookings?booking=" + c.booking_id}>
                    Redemption booking {c.booking_id}
                  </a>
                )}
                <div className="flex flex-wrap gap-4">
                  <button
                    onClick={() =>
                      act(() => navigator.clipboard.writeText(c.code))
                    }
                  >
                    Copy code
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(() => rpc("admin_resend_gift", { p_cert: c.id }))
                    }
                  >
                    Resend email
                  </button>
                  <button
                    onClick={() =>
                      act(async () => {
                        const { data: pdf, error } =
                          await supabase.functions.invoke("gift-pdf", {
                            body: { id: c.id },
                          });
                        if (error) throw error;
                        const url = URL.createObjectURL(pdf);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = "gift-certificate.pdf";
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      })
                    }
                  >
                    Download PDF
                  </button>
                </div>
                {c.booking_id && (
                  <details
                    onToggle={(e) => {
                      if (e.currentTarget.open)
                        loadSlots().catch((e) => E(e.message));
                    }}
                  >
                    <summary>Reschedule appointment</summary>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        act(() =>
                          rpc("reschedule_gift_booking", {
                            p_cert: c.id,
                            p_slot: f.get("slot"),
                            p_reason: f.get("reason"),
                          }),
                        );
                      }}
                    >
                      <select name="slot" required>
                        {slots.map((s) => (
                          <option key={s.id} value={s.id}>
                            {new Date(s.starts_at).toLocaleString()}
                          </option>
                        ))}
                      </select>
                      <input name="reason" placeholder="Reason" required />
                      <button disabled={busy}>Reschedule</button>
                    </form>
                  </details>
                )}
                <details>
                  <summary>Manage certificate</summary>
                  <form
                    className="grid gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = Object.fromEntries(
                        new FormData(e.currentTarget),
                      );
                      act(() =>
                        rpc("manage_gift", {
                          p_id: c.id,
                          p_reason: f.reason,
                          p_action: f.action,
                          p_service: f.service || null,
                          p_refund: f.amount
                            ? Math.round(Number(f.amount) * 100)
                            : null,
                        }),
                      );
                    }}
                  >
                    <select name="action">
                      <option value="revoke">Revoke</option>
                      <option value="replace">Replace</option>
                      {c.state==="blocked" && <option value="release">Resolve review and allow redemption</option>}
                      <option value="refund">Record external refund</option>
                    </select>
                    <select name="service">
                      <option value="">Replacement service</option>
                      {services
                        .filter((s) => s.active)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                    <input
                      name="amount"
                      placeholder="Refund amount USD"
                      type="number"
                      step=".01"
                      min=".01"
                    />
                    <input required name="reason" placeholder="Reason" />
                    <button disabled={busy}>Apply action</button>
                  </form>
                </details>
              </article>
            ))}
        </>
      )}
    </section>
  );
}
