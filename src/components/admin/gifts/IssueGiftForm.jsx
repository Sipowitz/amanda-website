import { useState } from "react";
import AdminCard from "../AdminCard";
import { paymentMethods, money, changeIssuePayment } from "./giftDisplay";
export function GiftField({ label, children }) {
  return (
    <label className="grid min-w-0 gap-2 text-sm font-medium text-[#344034]">
      {label}
      {children}
    </label>
  );
}
export default function IssueGiftForm({ services, busy, onIssue, onCancel }) {
  const offered = services.filter((s) => s.active);
  const [form, setForm] = useState(() => ({
    service: offered[0]?.id || "",
    method: "paypal",
    amount: ((offered[0]?.price_amount || 0) / 100).toFixed(2),
    amountEdited: false,
  }));
  const selected = services.find((s) => s.id === form.service);
  const heading = "mb-4 font-serif text-xl text-[#273128]";
  return (
    <AdminCard className="p-5 sm:p-8">
      <form
        className="grid max-w-3xl gap-7"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          onIssue({
            ...fields,
            method: form.method,
            amount: form.method === "complimentary" ? "0" : form.amount,
          });
        }}
      >
        <h2 className="font-serif text-2xl text-[#273128]">
          Issue certificate
        </h2>
        <fieldset disabled={busy} className="grid gap-7 disabled:opacity-60">
          <section>
            <h3 className={heading}>Service</h3>
            <GiftField label="Reading (required)">
              <select
                className="admin-select w-full"
                name="service"
                required
                value={form.service}
                onChange={(e) =>
                  setForm(
                    changeIssuePayment(
                      form,
                      { service: e.target.value },
                      services.find((s) => s.id === e.target.value)
                        ?.price_amount || 0,
                    ),
                  )
                }
              >
                {offered.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </GiftField>
            <p className="mt-3 text-sm text-[#5c645c]">
              Current price {money(selected?.price_amount)}
            </p>
          </section>
          <section>
            <h3 className={heading}>Purchaser Details</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <GiftField label="Purchaser name (required)">
                <input
                  className="admin-input w-full"
                  name="name"
                  maxLength={200}
                  required
                  autoComplete="name"
                />
              </GiftField>
              <GiftField label="Purchaser email (required)">
                <input
                  className="admin-input w-full"
                  name="email"
                  type="email"
                  maxLength={320}
                  required
                  autoComplete="email"
                />
              </GiftField>
            </div>
          </section>
          <section>
            <h3 className={heading}>Personalise the Certificate</h3>
            <div className="grid gap-4">
              <GiftField label="Recipient name (optional)">
                <input
                  className="admin-input w-full sm:max-w-sm"
                  name="recipient"
                  maxLength={200}
                />
              </GiftField>
              <GiftField label="Personal message (optional)">
                <textarea
                  className="admin-textarea w-full"
                  name="message"
                  rows={4}
                  maxLength={2000}
                />
              </GiftField>
            </div>
          </section>
          <section>
            <h3 className={heading}>Payment Details</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <GiftField label="Payment method (required)">
                <select
                  className="admin-select w-full"
                  name="method"
                  value={form.method}
                  onChange={(e) =>
                    setForm(
                      changeIssuePayment(
                        form,
                        { method: e.target.value },
                        selected?.price_amount || 0,
                      ),
                    )
                  }
                >
                  {Object.entries(paymentMethods)
                    .filter(([key]) => key !== "square")
                    .map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                </select>
              </GiftField>
              <GiftField label="Amount received in USD (required)">
                <input
                  className="admin-input w-full"
                  name="amount"
                  type="number"
                  min={form.method === "complimentary" ? 0 : 0.01}
                  step=".01"
                  required
                  readOnly={form.method === "complimentary"}
                  value={form.amount}
                  onChange={(e) =>
                    setForm(
                      changeIssuePayment(
                        form,
                        { amount: e.target.value },
                        selected?.price_amount || 0,
                      ),
                    )
                  }
                />
              </GiftField>
              <GiftField label="Payment reference (optional)">
                <input className="admin-input w-full" name="reference" />
              </GiftField>
            </div>
            <div className="mt-4">
              <GiftField label="Internal note (optional)">
                <textarea
                  className="admin-textarea w-full"
                  name="note"
                  rows={3}
                />
              </GiftField>
              <p className="mt-2 text-sm text-[#5c645c]">
                Internal notes are not visible to the purchaser or recipient.
              </p>
            </div>
          </section>
          <section>
            <h3 className={heading}>Delivery</h3>
            <label className="flex items-start gap-3 text-sm text-[#344034]">
              <input
                className="admin-checkbox mt-0.5 shrink-0"
                type="checkbox"
                name="send"
                defaultChecked
              />
              Email certificate to purchaser immediately
            </label>
            <p className="mt-2 text-sm text-[#5c645c]">
              You can also download or email the certificate later.
            </p>
          </section>
        </fieldset>
        <div className="flex flex-wrap gap-3">
          <button className="admin-button" disabled={busy || !offered.length}>
            {busy ? "Issuing…" : "Issue Certificate"}
          </button>
          <button
            type="button"
            className="admin-button-secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </AdminCard>
  );
}
