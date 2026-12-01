import { motion } from "framer-motion";
import { useState } from "react";

const iconClass = "h-6 w-6";

function IconCircle({ children, size = "default" }) {
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full border border-[#f1e8ca]/12 bg-[#f1e8ca]/[0.07] text-[#f1e8ca]/85 ${
        size === "large" ? "h-14 w-14 sm:h-16 sm:w-16" : "h-12 w-12"
      }`}
    >
      {children}
    </span>
  );
}

function EnvelopeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={iconClass} aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden="true">
      <path d="M7.2 3.8 9.7 7a1.5 1.5 0 0 1-.1 2l-1.4 1.4a15.7 15.7 0 0 0 5.4 5.4l1.4-1.4a1.5 1.5 0 0 1 2-.1l3.2 2.5a1.5 1.5 0 0 1 .4 1.8l-.7 1.7a2 2 0 0 1-1.9 1.2A15.5 15.5 0 0 1 2.5 6a2 2 0 0 1 1.2-1.9l1.7-.7a1.5 1.5 0 0 1 1.8.4Z" />
    </svg>
  );
}

function LocationIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden="true">
      <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

function TikTokIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden="true">
      <path d="M14 4v10.2a4.2 4.2 0 1 1-3.4-4.1" />
      <path d="M14 4c.7 2.5 2.4 4 5 4.4" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={iconClass} aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r=".8" fill="currentColor" stroke="none" />
    </svg>
  );
}

const contactDetails = [
  {
    label: "Email:",
    value: "reach.amanda.beach@gmail.com",
    href: "mailto:reach.amanda.beach@gmail.com",
    icon: <EnvelopeIcon />,
  },
  {
    label: "Phone:",
    value: "(831) 440-6599",
    href: "tel:+18314406599",
    icon: <PhoneIcon />,
    hidden: true, // Temporarily hidden; remove to restore the phone contact.
  },
  {
    label: "Service Area:",
    value: "Available for private sessions, parties, and public events.",
    icon: <LocationIcon />,
  },
];

const socialLinks = [
  {
    platform: "TikTok",
    handle: "@amandabeachintuitive",
    href: "https://www.tiktok.com/@amandabeachintuitive?_r=1&_t=ZT-98vbapFjf37",
    icon: <TikTokIcon />,
  },
  {
    platform: "Instagram",
    handle: "@herbeachness",
    href: "https://www.instagram.com/herbeachness?igsh=cGRqN255Z2FhY3Nn&utm_source=qr",
    icon: <InstagramIcon />,
  },
];

const paymentMethods = [
  { name: "PayPal", value: "reach.amanda.beach@gmail.com", logo: "/payment-logos/paypal.svg" },
  { name: "Venmo", value: "@reachamandabeach", logo: "/payment-logos/venmo.svg", href: "https://venmo.com/u/reachamandabeach" },
  { name: "Cash App", value: "$paythebeaches", logo: "/payment-logos/cash-app.svg", href: "https://cash.app/$paythebeaches" },
  { name: "Zelle", value: "reach.amanda.beach@gmail.com", logo: "/payment-logos/zelle.png" },
];

export default function Contact() {
  const [copyStatus, setCopyStatus] = useState("");

  async function copyEmail(method) {
    try {
      await navigator.clipboard.writeText(method.value);
      setCopyStatus(`${method.name} email copied to clipboard.`);
    } catch {
      setCopyStatus(`Could not copy the ${method.name} email. Please select and copy it manually.`);
    }
  }

  return (
    <section className="px-4 pb-16 sm:px-6 sm:pb-24">
      <div className="mx-auto w-full max-w-7xl">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          className="max-w-5xl"
        >
          <p className="mb-4 text-sm uppercase tracking-[0.35em] text-[#f1e8ca]/60">
            Contact
          </p>

          <h1 className="mb-8 text-4xl font-light leading-[1.05] text-[#f1e8ca] sm:text-5xl md:text-7xl">
            Get in Touch
          </h1>

          <p className="mb-12 max-w-4xl text-base leading-[1.9] text-[#f1e8ca]/80 sm:mb-16 sm:text-lg">
            Whether you're interested in a private reading, booking an event, or
            simply have a question, I'd love to hear from you.
          </p>

          <div className="space-y-6">
            <div className="rounded-3xl border border-white/10 bg-black/10 p-4 shadow-[0_18px_44px_rgba(22,34,22,0.17),0_4px_12px_rgba(22,34,22,0.06),inset_0_1px_0_rgba(241,232,202,0.12)] backdrop-blur-md sm:p-8 md:p-10">
              <h2 className="mb-6 text-2xl font-light text-[#f1e8ca] sm:mb-8 sm:text-3xl">
                Contact Details
              </h2>

              <div className="space-y-6 sm:space-y-7">
                {contactDetails.filter((detail) => !detail.hidden).map((detail) => (
                  <div key={detail.label} className="flex min-w-0 items-start gap-3 sm:items-center sm:gap-5">
                    <IconCircle>{detail.icon}</IconCircle>
                    <p className="min-w-0 flex-1 text-base leading-7 text-[#f1e8ca]/80 sm:text-lg">
                      <span className="block font-semibold text-[#f1e8ca] sm:inline">{detail.label}</span>{" "}
                      {detail.href ? (
                        <a href={detail.href} className="break-all transition-colors duration-300 hover:text-[#fff9e5] sm:break-words">
                          {detail.value}
                        </a>
                      ) : (
                        detail.value
                      )}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-3xl border border-white/10 bg-black/10 p-4 shadow-[0_18px_44px_rgba(22,34,22,0.17),0_4px_12px_rgba(22,34,22,0.06),inset_0_1px_0_rgba(241,232,202,0.12)] backdrop-blur-md sm:p-8 md:p-10">
              <h2 className="mb-3 text-2xl font-light text-[#f1e8ca] sm:text-3xl">Alternative Payment Methods</h2>
              <p className="mb-4 text-base leading-7 text-[#f1e8ca]/80">You can also send payments directly to Amanda using any of the following services.</p>
              <div className="grid gap-3 md:grid-cols-2">
                {paymentMethods.map((method) => (
                  <div key={method.name} className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.045] p-3 sm:p-4">
                    <div className="mb-2 flex h-9 items-center">
                      <span className={`flex h-9 w-[88px] items-center justify-center rounded-md ${method.name === "PayPal" || method.name === "Zelle" ? "bg-[#f1e8ca] px-1" : ""}`}>
                        <img src={method.logo} alt={method.name} className="max-h-7 w-20 max-w-full object-contain" />
                      </span>
                    </div>
                    <p className="break-all text-base text-[#f1e8ca]">{method.value}</p>
                    {method.href ? (
                      <a href={method.href} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center rounded-lg border border-[#f1e8ca]/40 px-4 text-sm font-medium text-[#f1e8ca] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f1e8ca]">Open {method.name} <span className="sr-only">(opens in a new tab)</span></a>
                    ) : (
                      <button type="button" onClick={() => copyEmail(method)} aria-label={`Copy ${method.name} email address`} className="mt-2 inline-flex min-h-11 items-center rounded-lg border border-[#f1e8ca]/40 px-4 text-sm font-medium text-[#f1e8ca] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f1e8ca]">Copy email</button>
                    )}
                  </div>
                ))}
              </div>
              <p role="status" aria-live="polite" className={`${copyStatus ? "mt-2" : ""} text-sm text-[#f1e8ca]`}>{copyStatus}</p>
              <p className="mt-3 text-base leading-7 text-[#f1e8ca]/80">Please note that direct payments do not automatically create or confirm a booking.</p>
            </div>

            <div className="rounded-3xl border border-white/10 bg-black/10 p-4 shadow-[0_18px_44px_rgba(22,34,22,0.17),0_4px_12px_rgba(22,34,22,0.06),inset_0_1px_0_rgba(241,232,202,0.12)] backdrop-blur-md sm:p-8 md:p-10">
              <h2 className="mb-6 text-2xl font-light text-[#f1e8ca] sm:mb-8 sm:text-3xl">
                Socials
              </h2>

              <div className="grid gap-4 md:grid-cols-2">
                {socialLinks.map((social) => (
                  <a
                    key={social.platform}
                    href={social.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.045] p-3 shadow-[0_5px_14px_rgba(22,34,22,0.10),inset_0_1px_0_rgba(241,232,202,0.08)] transition-colors duration-300 hover:border-[#f1e8ca]/22 hover:bg-white/[0.075] sm:gap-5 sm:p-5"
                  >
                    <IconCircle size="large">{social.icon}</IconCircle>

                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-medium uppercase tracking-[0.24em] text-[#f1e8ca]/55 sm:text-xs">
                        {social.platform}
                      </p>
                      <p className="mt-1 break-all text-base text-[#f1e8ca] sm:break-words sm:text-lg">
                        {social.handle}
                      </p>
                    </div>

                    <span aria-hidden="true" className="shrink-0 text-xl text-[#f1e8ca]/55 transition duration-300 group-hover:translate-x-1 group-hover:text-[#f1e8ca]">
                      →
                    </span>
                  </a>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
