import { useEffect, useRef, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { buildSquareVerificationDetails } from "../services/squareVerification";

const storageKey = "amanda:gift-payment";
async function payment(action, identity, details = {}) {
  const { data, error } = await supabase.functions.invoke("gift-payment", {
    body: { action, ...identity, ...details },
  });
  if (error)
    throw new Error("Payment status is unavailable. Please check again.");
  return data;
}
let sdk;
function loadSquare() {
  if (window.Square) return Promise.resolve(window.Square);
  if (!sdk)
    sdk = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src =
        import.meta.env.VITE_SQUARE_ENVIRONMENT === "production"
          ? "https://web.squarecdn.com/v1/square.js"
          : "https://sandbox.web.squarecdn.com/v1/square.js";
      script.onload = () => resolve(window.Square);
      script.onerror = () => {
        sdk = null;
        reject(new Error("Secure card form unavailable."));
      };
      document.head.appendChild(script);
    });
  return sdk;
}

export default function GiftCertificates() {
  const navigate = useNavigate();
  const [params] = useSearchParams(),
    [services, setServices] = useState(null),
    [selected, setSelected] = useState(""),
    [feedback, setFeedback] = useState(""),
    [busy, setBusy] = useState(false);
  const [identity, setIdentity] = useState(() =>
    JSON.parse(sessionStorage.getItem(storageKey) || "null"),
  );
  const [cardReady, setCardReady] = useState(false),
    card = useRef(null),
    lock = useRef(false);
  const service = services?.find((s) => s.id === selected);
  useEffect(() => {
    let alive = true;
    supabase.rpc("gift_services").then(({ data, error }) => {
      if (!alive) return;
      if (error) {
        setFeedback("Services could not be loaded.");
        return;
      }
      setServices(data);
      setSelected(
        (data.find((s) => s.slug === params.get("service")) || data[0])?.id ||
          "",
      );
    });
    return () => {
      alive = false;
    };
  }, [params]);
  useEffect(() => {
    if (!service || identity) return;
    let alive = true,
      instance;
    loadSquare()
      .then(async (Square) => {
        instance = await Square.payments(
          import.meta.env.VITE_SQUARE_APPLICATION_ID,
          import.meta.env.VITE_SQUARE_LOCATION_ID,
        ).card();
        if (!alive) {
          await instance.destroy();
          return;
        }
        await instance.attach("#gift-card");
        if (alive) {
          card.current = instance;
          setCardReady(true);
        }
      })
      .catch(() => {
        if (alive) setFeedback("Secure card form unavailable.");
      });
    return () => {
      alive = false;
      setCardReady(false);
      card.current = null;
      instance?.destroy();
    };
  }, [service, identity]);
  async function status() {
    try {
      const result = await payment("status", identity);
      if (
        ["completed", "failed", "cancelled", "reserved"].includes(result.status)
      ) {
        if (result.status === "reserved")
          await payment("cancel_reserved", identity);
        sessionStorage.removeItem(storageKey);
        setIdentity(null);
        setFeedback(
          result.status === "completed"
            ? "Your certificate has been issued. Check your email."
            : result.status === "reserved"
              ? "Payment has not started. You can try again."
              : "Payment did not complete.",
        );
      } else
        setFeedback(
          "Square is verifying your payment. Your certificate will be emailed after confirmation.",
        );
    } catch (e) {
      setFeedback(e.message);
    }
  }
  async function buy(event) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const details = Object.fromEntries(new FormData(event.currentTarget));
    const attempt = {
      requestId: crypto.randomUUID(),
      token: Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join(""),
    };
    try {
      const token = await card.current.tokenize(
        buildSquareVerificationDetails({
          amountMinor: service.price_amount,
          currency: "USD",
          buyerContact: { givenName: details.name, email: details.email },
        }),
      );
      if (token.status !== "OK")
        throw new Error("Please review your card details.");
      await payment("start", attempt, {
        service: selected,
        price: service.price_amount,
        details,
      });
      sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      setIdentity(attempt);
      const result = await payment("submit", attempt, { source: token.token });
      setFeedback(
        result.status === "completed"
          ? "Your certificate has been issued. Check your email."
          : "Check your payment status below.",
      );
    } catch (e) {
      setFeedback(e.message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <main className="mx-auto max-w-2xl px-6 py-32 text-[#f1e8ca]">
      <h1 className="font-serif text-5xl">Gift Certificates</h1>
      <p className="my-6">
        Give a reading with Amanda. The recipient can book their service
        whenever they’re ready. Certificates have no expiry.
      </p>
      {identity ? (
        <button disabled={busy} onClick={status}>
          Check payment status
        </button>
      ) : services?.length ? (
        <form onSubmit={buy} className="grid gap-5 rounded-3xl bg-black/15 p-6">
          <label>
            Service
            <select
              className="block w-full bg-[#263e32] p-3"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · ${(s.price_amount / 100).toFixed(2)}
                </option>
              ))}
            </select>
          </label>
          {[
            ["name", "Your name"],
            ["email", "Your email"],
            ["recipient", "Recipient name (optional)"],
            ["message", "Personal message (optional)"],
          ].map(([name, label]) => (
            <label key={name}>
              {label}
              <input
                className="block w-full rounded-lg border p-3"
                name={name}
                type={name === "email" ? "email" : "text"}
                maxLength={
                  name === "message" ? 2000 : name === "email" ? 320 : 200
                }
                required={["name", "email"].includes(name)}
              />
            </label>
          ))}
          <div id="gift-card" />
          <button
            disabled={busy || !cardReady}
            className="rounded-full border px-6 py-3"
          >
            Purchase certificate
          </button>
        </form>
      ) : (
        <p>
          {services
            ? "Gift certificates are currently unavailable."
            : "Loading services…"}
        </p>
      )}
      <form
        className="mt-8"
        onSubmit={async (e) => {
          e.preventDefault();
          const code = new FormData(e.currentTarget)
            .get("code")
            .trim()
            .toUpperCase();
          const { data, error } = await supabase.rpc("gift_service_for_code", {
            p_code: code,
          });
          if (error || !data) {
            setFeedback("This certificate is unavailable.");
            return;
          }
          sessionStorage.setItem(
            "amanda:gift-booking",
            JSON.stringify({ service: data, code }),
          );
          navigate(
            "/services/" +
              data.slug +
              "/" +
              (data.booking_mode === "timed" ? "book" : "request"),
          );
        }}
      >
        <label>
          Redeem a certificate{" "}
          <input name="code" required placeholder="Certificate code" />
        </label>{" "}
        <button>Find my service</button>
      </form>
      <p role="status" className="mt-5">
        {feedback}
      </p>
    </main>
  );
}
