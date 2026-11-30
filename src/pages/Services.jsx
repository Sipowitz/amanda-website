import {supabase} from "../lib/supabase";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Link, Outlet, useMatch } from "react-router-dom";

import { getActiveServices } from "../services/bookingService";

const partiesAndEvents = {
  title: "Parties and Events",
  description: "Book me for your party or event",
};

function formatPrice(amount, currency) {
  return (amount / 100).toLocaleString("en-US", { style: "currency", currency });
}

function ServiceCard({ giftEligible, service, bookable = false, disabledAction = false, sectioned = false, index }) {
  const timed = service.booking_mode === "timed";
  const route = bookable ? `/services/${service.slug}/${timed ? "book" : "request"}` : null;
  const Heading = bookable || sectioned ? "h3" : "h2";
  const actionClassName = "mt-10 inline-flex items-center gap-3 rounded-full border border-[#f1e8ca]/30 px-6 py-3 text-sm font-medium uppercase tracking-[0.18em] text-[#f1e8ca] shadow-[0_5px_14px_rgba(22,34,22,0.14),inset_0_1px_0_rgba(241,232,202,0.10)] transition-all duration-300";

  return <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.1 + index * 0.08, ease: [0.22, 1, 0.36, 1] }} className="rounded-3xl border border-white/10 bg-black/10 p-8 shadow-[0_18px_44px_rgba(22,34,22,0.17),0_4px_12px_rgba(22,34,22,0.06),inset_0_1px_0_rgba(241,232,202,0.12)] backdrop-blur-md md:p-10">
    <Heading className="text-3xl font-light text-[#f1e8ca]">{service.name || service.title}</Heading>
    {bookable && <div className="mt-3 flex flex-wrap items-center gap-3"><p className="text-2xl font-light text-[#f1e8ca]">{formatPrice(service.price_amount, service.currency)}</p>{timed && <span className="text-xs uppercase tracking-[0.18em] text-[#f1e8ca]/50">{service.duration_minutes} minutes</span>}</div>}
    <p className="mt-5 max-w-3xl text-lg leading-[1.8] text-[#f1e8ca]/75">{service.public_summary || service.description}</p>
    {route && <Link to={route} state={{ openedFromServices: true }} data-service-trigger={service.slug} className={`${actionClassName} hover:border-[#f1e8ca]/60 hover:bg-white/10 hover:shadow-[0_7px_18px_rgba(22,34,22,0.18),inset_0_1px_0_rgba(241,232,202,0.13)]`}>{timed ? "Book now" : "Request now"}<span aria-hidden="true">-&gt;</span></Link>}
    {giftEligible && <Link className="ml-4 text-sm underline" to={`/gift-certificates?service=${encodeURIComponent(service.slug)}`}>Give as a gift</Link>}
    {disabledAction && <button type="button" disabled className={`${actionClassName} cursor-not-allowed`}>Request info<span aria-hidden="true">→</span></button>}
  </motion.div>;
}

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

  const serviceGroups = [
    { id: "tiktok-readings", title: "Live Readings", services: services.filter((service) => service.category === "tiktok") },
    { id: "voice-memo-readings", title: "Voice Memo Readings", description: "Receive a personal recorded reading, with no appointment needed.", services: services.filter((service) => (service.category || (service.booking_mode === "timed" ? "live" : "voice_memo")) === "voice_memo") },
    { id: "live-readings", title: "Personal Readings", description: "Book a personal, one-to-one reading at a time that suits you.", services: services.filter((service) => (service.category || (service.booking_mode === "timed" ? "live" : "voice_memo")) === "live") },
  ].filter((group) => group.services.length > 0);
  const urgentVoiceMemoService = services.find((service) => service.slug === "urgent-read");
  const urgentRoute = urgentVoiceMemoService ? `/services/${urgentVoiceMemoService.slug}/${urgentVoiceMemoService.booking_mode === "timed" ? "book" : "request"}` : null;

  return <>
    <section aria-hidden={modalOpen ? "true" : undefined} inert={modalOpen} className="px-6 pb-24">
      <div className="mx-auto w-full max-w-7xl"><motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }} className="max-w-5xl">
        <p className="mb-4 text-sm uppercase tracking-[0.35em] text-[#f1e8ca]/60">Services</p>
        <h1 className="mb-8 text-5xl font-light leading-[1.05] text-[#f1e8ca] md:text-7xl">Ways to Work Together</h1>
        <p className="mb-16 max-w-4xl text-lg leading-[1.9] text-[#f1e8ca]/80">Choose the personal reading or event service that feels right for you.</p>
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
