import ServiceCard from "../components/services/ServiceCard";
import { getServiceGroups } from "../components/services/serviceGroups";
import {supabase} from "../lib/supabase";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Link, Outlet, useMatch } from "react-router-dom";

import { getActiveServices } from "../services/bookingService";

const partiesAndEvents = {
  title: "Parties and Events",
  description: "Book me for your party or event",
};

export default function Services() {
  const modalOpen = Boolean(useMatch("/services/:serviceSlug/:bookingAction"));
  const [eligible,setEligible]=useState([]);
  useEffect(()=>{supabase.rpc("gift_services").then(({data})=>setEligible((data||[]).map(s=>s.id)));},[]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    getActiveServices().then((result) => { if (active) setServices(result); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const serviceGroups = getServiceGroups(services);
  const urgentVoiceMemoService = services.find((service) => service.slug === "urgent-read");
  const urgentRoute = urgentVoiceMemoService ? `/services/${urgentVoiceMemoService.slug}/${urgentVoiceMemoService.booking_mode === "timed" ? "book" : "request"}` : null;

  return <>
    <section aria-hidden={modalOpen ? "true" : undefined} inert={modalOpen} className="px-6 pb-24">
      <div className="mx-auto w-full max-w-7xl"><motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }} className="max-w-5xl">
        <p className="mb-4 text-sm uppercase tracking-[0.35em] text-[#f1e8ca]/60">Services</p>
        <h1 className="mb-8 text-5xl font-light leading-[1.05] text-[#f1e8ca] md:text-7xl">Ways to Work Together</h1>
        <p className="mb-16 max-w-4xl text-lg leading-[1.9] text-[#f1e8ca]/80">Choose the personal reading or event service that feels right for you.</p>
        <section aria-labelledby="tiktok-live-information-heading" className="mb-16">
          <h2 id="tiktok-live-information-heading" className="text-3xl font-light text-[#f1e8ca] md:text-4xl">Tik Tok Live Readings</h2>
          <div className="mt-8 rounded-3xl border border-white/10 bg-black/10 p-8 shadow-[0_18px_44px_rgba(22,34,22,0.17),0_4px_12px_rgba(22,34,22,0.06),inset_0_1px_0_rgba(241,232,202,0.12)] backdrop-blur-md md:p-10">
            <h3 className="text-2xl font-light text-[#f1e8ca]">Paying for a reading during Tik Tok live</h3>
            <div className="mt-5 max-w-3xl space-y-5 text-lg leading-[1.8] text-[#f1e8ca]/75">
              <p>Choose your type of reading:</p>
              <ul className="space-y-2">
                <li><strong className="font-semibold text-[#f1e8ca]">$5</strong> – Reconciliation/getting back together</li>
                <li><strong className="font-semibold text-[#f1e8ca]">$10</strong> – Full read with no follow up questions</li>
                <li><strong className="font-semibold text-[#f1e8ca]">$20</strong> – Full read with follow up questions</li>
              </ul>
              <p>Go to the <Link to="/contact" className="text-[#f1e8ca] underline decoration-[#f1e8ca]/50 underline-offset-4 transition-colors hover:text-white focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f1e8ca]">Contact page</Link> and pick your payment method (PayPal, Venmo, Cash App, or Zelle). Once you have paid, let the reader and the mods know in the chat. When your payment is received, your reading will begin. Thank you!</p>
            </div>
          </div>
        </section>
        {error && <p role="status" className="mb-8 text-[#f1e8ca]/70">Services could not be loaded. Please try again shortly.</p>}
        {loading ? <p className="text-[#f1e8ca]/70">Loading services...</p> : <div className="space-y-16">
          {serviceGroups.map((group, groupIndex) => <section key={group.id} aria-labelledby={`${group.id}-heading`}>
            <h2 id={`${group.id}-heading`} className="text-3xl font-light text-[#f1e8ca] md:text-4xl">{group.title}</h2>
            {group.description && <p className="mt-3 max-w-3xl text-lg leading-[1.8] text-[#f1e8ca]/75">{group.description}</p>}
            {group.id === "voice-memo-readings" && <p className="mt-6 max-w-3xl text-base italic leading-[1.8] text-[#f1e8ca]/75">I aim to respond to Voice Memo Reading requests within 24 hours, although occasionally it may take up to 48 hours. If you require a quicker response, please book an {urgentRoute ? <Link to={urgentRoute} state={{ openedFromServices: true }} className="text-[#f1e8ca] underline decoration-[#f1e8ca]/50 underline-offset-4 transition-colors hover:text-white focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f1e8ca]">Urgent Voice Memo Reading</Link> : "Urgent Voice Memo Reading"}.</p>}
            <div className="mt-8 space-y-6">
              {group.services.map((service, index) => <ServiceCard giftEligible={eligible.includes(service.id)} key={`booking:${service.slug}`} service={service} bookable index={groupIndex === 0 ? index : serviceGroups[0].services.length + index} />)}
            </div>
          </section>)}
          <section aria-labelledby="parties-and-events-heading">
            <h2 id="parties-and-events-heading" className="text-3xl font-light text-[#f1e8ca] md:text-4xl">Parties and Events</h2>
            <div className="mt-8 space-y-6">
              <ServiceCard service={partiesAndEvents} disabledAction sectioned index={services.length} />
            </div>
          </section>
        </div>}
      </motion.div></div>
    </section>
    <Outlet />
  </>;
}
