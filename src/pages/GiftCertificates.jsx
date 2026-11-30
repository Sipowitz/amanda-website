import PublicPageContent from "../components/PublicPageContent";
import ServiceCard from "../components/services/ServiceCard";
import { getServiceGroups } from "../components/services/serviceGroups";
import { getActiveServices } from "../services/bookingService";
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
  const [servicesLoading, setServicesLoading] = useState(true);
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
  const purchaseForm = useRef(null);
  const serviceGroups = getServiceGroups(services || []);
  const service = services?.find((s) => s.id === selected);
  useEffect(() => {
    let alive = true;
    setServicesLoading(true);
    Promise.all([supabase.rpc("gift_services"), getActiveServices()]).then(([{data, error}, catalogue]) => {
      if (!alive) return;
      if (error) throw error;
      const eligible = new Map(data.map(service => [service.id, service]));
      const offered = catalogue.filter(service => eligible.has(service.id)).map(service => ({...service, ...eligible.get(service.id)}));
      setServices(offered);
      setSelected((offered.find(service => service.slug === params.get("service")) || offered[0])?.id || "");
    }).catch(() => { if (alive) setFeedback("Services could not be loaded."); }).finally(() => {if (alive) setServicesLoading(false);});
    return () => {
      alive = false;
    };
  }, [params]);
  useEffect(() => {
    if (servicesLoading || !service || identity) return;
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
  }, [service, identity, servicesLoading]);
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
  const cardClass =
    "rounded-3xl border border-white/10 bg-black/10 p-8 shadow-[0_18px_44px_rgba(22,34,22,0.17),0_4px_12px_rgba(22,34,22,0.06),inset_0_1px_0_rgba(241,232,202,0.12)] backdrop-blur-md md:p-10";
  const inputClass =
    "mt-2 block w-full min-w-0 rounded-2xl border border-[#f1e8ca]/30 bg-black/10 px-5 py-4 text-base text-[#f1e8ca] placeholder:text-[#f1e8ca]/55 outline-none transition focus:border-[#f1e8ca]/70 focus:ring-1 focus:ring-[#f1e8ca]/40";
  const buttonClass =
    "inline-flex items-center justify-center rounded-full border border-[#f1e8ca]/30 px-6 py-3 text-sm font-medium uppercase tracking-[0.18em] text-[#f1e8ca] shadow-[0_5px_14px_rgba(22,34,22,0.14),inset_0_1px_0_rgba(241,232,202,0.10)] transition hover:border-[#f1e8ca]/60 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f1e8ca] disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <section className="px-6 pb-24 text-[#f1e8ca]">
      <div className="mx-auto w-full max-w-7xl">
        <PublicPageContent>
          <p className="mb-4 text-sm uppercase tracking-[0.35em] text-[#f1e8ca]/60">
            Gift Certificates
          </p>
          <h1 className="mb-8 text-5xl font-light leading-[1.05] md:text-7xl">
            Give the Gift of a Reading
          </h1>
          <p className="mb-16 max-w-4xl text-lg leading-[1.9] text-[#f1e8ca]/80">
            Give a reading with Amanda. The recipient can book their service
            whenever they’re ready. Certificates have no expiry.
          </p>
          {identity && (
            <p className="mb-8">
              <button
                type="button"
                disabled={busy}
                onClick={status}
                className="text-sm text-[#f1e8ca]/75 underline decoration-[#f1e8ca]/40 underline-offset-4 hover:text-[#f1e8ca] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f1e8ca]"
              >
                Check payment status
              </button>
            </p>
          )}
          {!servicesLoading && !identity && !!services?.length && (
            <section aria-labelledby="purchase-gift-heading" className="mb-16">
              <h2 id="purchase-gift-heading" className="sr-only">Choose a reading to give</h2>
              <div className="space-y-16">
                {serviceGroups.map(group => <section key={group.id} aria-labelledby={group.id + "-gift-heading"}>
                  <h2 id={group.id + "-gift-heading"} className="text-3xl font-light md:text-4xl">{group.title}</h2>
                  {group.description && <p className="mt-3 max-w-3xl text-lg leading-[1.8] text-[#f1e8ca]/75">{group.description}</p>}
                  <div className="mt-8 space-y-6">
                    {group.services.map((offering, index) => <ServiceCard key={offering.id} service={offering} index={index} selected={selected === offering.id} onPurchaseGift={() => {
                      setSelected(offering.id);
                      purchaseForm.current?.scrollIntoView({behavior: "smooth", block: "start"});
                      purchaseForm.current?.focus({preventScroll: true});
                    }} />)}
                  </div>
                </section>)}
              </div>
              <form ref={purchaseForm} tabIndex={-1} aria-labelledby="selected-gift-heading" onSubmit={buy} className={cardClass + " mt-16 grid scroll-mt-28 gap-6 focus:outline-none"}>
                <div><p className="mb-3 text-sm uppercase tracking-[0.18em] text-[#f1e8ca]/75">Selected gift certificate</p><h2 id="selected-gift-heading" className="font-serif text-3xl font-light md:text-4xl">{service?.name}</h2><p className="mt-3 text-2xl font-light">{((service?.price_amount || 0) / 100).toLocaleString("en-US", {style: "currency", currency: "USD"})}</p></div>
                <div className="grid gap-6 sm:grid-cols-2">
                  {[
                    ["name", "Your name"],
                    ["email", "Your email"],
                    ["recipient", "Recipient name (optional)"],
                    ["message", "Personal message (optional)"],
                  ].map(([name, label]) => (
                    <label
                      key={name}
                      className={
                        "min-w-0 text-sm text-[#f1e8ca]/85 " +
                        (name === "message" ? "sm:col-span-2" : "")
                      }
                    >
                      {label}
                      {name === "message" ? (
                        <textarea
                          className={inputClass}
                          name={name}
                          maxLength={2000}
                          rows={4}
                        />
                      ) : (
                        <input
                          className={inputClass}
                          name={name}
                          type={name === "email" ? "email" : "text"}
                          maxLength={name === "email" ? 320 : 200}
                          required={["name", "email"].includes(name)}
                        />
                      )}
                    </label>
                  ))}
                </div>
                <div id="gift-card" className="min-w-0" />
                <button
                  disabled={busy || !cardReady}
                  className={buttonClass + " w-full sm:w-fit"}
                >
                  Purchase certificate
                </button>
              </form>
            </section>
          )}
          {servicesLoading && (
            <p className="mb-8 text-[#f1e8ca]/75">Loading services…</p>
          )}
          {!servicesLoading && (
          <section aria-labelledby="redeem-gift-heading" className={cardClass}>
            <h2
              id="redeem-gift-heading"
              className="text-3xl font-light md:text-4xl"
            >
              Already have a gift certificate?
            </h2>
            <p className="mt-3 max-w-3xl text-lg leading-[1.8] text-[#f1e8ca]/80">
              Enter your certificate code to find your reading and book with
              Amanda.
            </p>
            <form
              className="mt-8 flex flex-col gap-5 sm:flex-row sm:items-end"
              onSubmit={async (e) => {
                e.preventDefault();
                const code = new FormData(e.currentTarget)
                  .get("code")
                  .trim()
                  .toUpperCase();
                const { data, error } = await supabase.rpc(
                  "gift_service_for_code",
                  {
                    p_code: code,
                  },
                );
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
              <label className="min-w-0 flex-1 text-sm text-[#f1e8ca]/85">
                Certificate code
                <input
                  className={inputClass}
                  name="code"
                  required
                  placeholder="GC-XXXX-XXXX"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                />
              </label>
              <button className={buttonClass + " shrink-0 sm:mb-1"}>
                Redeem certificate
              </button>
            </form>
          </section>
          )}
          <p
            role="status"
            className="mt-6 text-base leading-relaxed text-[#f1e8ca]/85"
          >
            {feedback}
          </p>
        </PublicPageContent>
      </div>
    </section>
  );
}
