import { clearFreeDiscountRequest, readFreeDiscountRequest, storeFreeDiscountRequest } from "../services/freeDiscountRecovery";
import useBusinessClock from "../hooks/useBusinessClock";
import { isSlotWithinBookingCutoff } from "../utils/slotTime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { format } from "date-fns";
import { motion } from "framer-motion";
import { Link, useParams } from "react-router-dom";

import DateSelector from "../components/booking/DateSelector";
import TimeSlotPicker from "../components/booking/TimeSlotPicker";
import BookingForm from "../components/booking/BookingForm";
import BookingRequestSummary from "../components/booking/BookingRequestSummary";
import BookingSuccess from "../components/booking/BookingSuccess";
import SquareCardPayment from "../components/booking/SquareCardPayment";

import {
  abandonTimedPaymentBooking,
  cleanupTimedCheckout,
  getDirectPaymentStatus,
  createBooking,
  createDiscountedPendingPaymentBooking,
  createPendingPaymentBooking,
  getAvailableSlots,
  getServiceBySlug,
  quoteDirectPaymentDiscount,
} from "../services/bookingService";
import {
  clearPaymentIdentity,
  readPaymentIdentity,
  storePaymentIdentity,
} from "../services/paymentRecovery";

import { createCheckoutEntryPolicy, resolveTimedPaymentEntry, terminateTimedPaymentCheckout } from "../services/timedPaymentEntry";

import { clearCleanupMarker, getCleanupStorage, isCleanupStorageEvent, resolveOutstandingTimedCleanups } from "../services/timedCheckoutCleanup";

const checkoutEntryPolicy = createCheckoutEntryPolicy(
  window.performance.getEntriesByType("navigation")[0]?.type,
  window.location.pathname,
);

function formatPrice(amount, currency) {
  return (amount / 100).toLocaleString("en-US", {
    style: "currency",
    currency,
  });
}

export default function Booking({ expectedMode, modal = false }) {
  const { serviceSlug } = useParams();
  const { now, timezone, today } = useBusinessClock();
  const [service, setService] = useState(null);
  const [slots, setSlots] = useState([]);
  const [selectedDate, setSelectedDate] = useState(null);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [cleanupBlocked, setCleanupBlocked] = useState(false);
  const [cleanupCheck, setCleanupCheck] = useState(0);
  const [checkingCleanup, setCheckingCleanup] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [discountSettled, setDiscountSettled] = useState(false);
  const [recoveryBlocked, setRecoveryBlocked] = useState(false);
  const [paymentIdentity, setPaymentIdentity] = useState(null);
  const [recoveredBookingDetails, setRecoveredBookingDetails] = useState(null);
  const [bookingFormData, setBookingFormData] = useState({
    name: "",
    email: "",
    phone: "",
    message: "",
    tiktokUsername: "",
  });
  const [discountCode, setDiscountCode] = useState("");
  const [appliedDiscountQuote, setAppliedDiscountQuote] = useState(null);
  const [discountState, setDiscountState] = useState("idle");
  const [discountMessage, setDiscountMessage] = useState("");
  const [error, setError] = useState("");
  const entryRef = useRef(null);
  const discountRequestRef = useRef(0);

  useEffect(() => {
    let active = true;
    // Preserve the decision across StrictMode effect replay and async rerenders.
    if (entryRef.current?.serviceSlug !== serviceSlug) {
      entryRef.current = {
        serviceSlug,
        recover: checkoutEntryPolicy(window.location.pathname),
        resolution: null,
      };
    }
    const entry = entryRef.current;

    async function loadBookingPage() {
      try {
        setLoading(true);
        setCheckingCleanup(true);
        setCleanupBlocked(false);
        setRecoveryBlocked(false);
        setError("");
        setService(null);
        setSlots([]);
        setSelectedDate(null);
        setSelectedSlot(null);
        setSuccess(false);
        setDiscountSettled(false);
        setPaymentIdentity(null);
        setRecoveredBookingDetails(null);
        setBookingFormData({ name: "", email: "", phone: "", message: "", tiktokUsername: "" });
        ++discountRequestRef.current;
        setDiscountCode("");
        setAppliedDiscountQuote(null);
        setDiscountState("idle");
        setDiscountMessage("");

        const giftEntry=JSON.parse(sessionStorage.getItem("amanda:gift-booking")||"null");
        const gift=giftEntry?.service?.slug===serviceSlug?giftEntry:null;
        const resolvedService = gift?.service || await getServiceBySlug(serviceSlug);
        if(gift){
          setDiscountCode(gift.code);
          const quote=await quoteDirectPaymentDiscount({serviceId:resolvedService.id,discountCode:gift.code});
          if(active && quote.accepted){setAppliedDiscountQuote(quote);setDiscountState("applied");}
        }

        if (resolvedService.booking_mode !== expectedMode) {
          throw new Error("This booking route does not match the selected service.");
        }

        if (!active) return;
        setService(resolvedService);
        const freeRecovery = readFreeDiscountRequest(window.sessionStorage, serviceSlug, resolvedService.id);
        if (freeRecovery) {
          try {
            entry.freeResolution ||= createDiscountedPendingPaymentBooking(freeRecovery);
            const recovered = await entry.freeResolution;
            if (!active) return;
            clearFreeDiscountRequest(window.sessionStorage, serviceSlug);
            entry.freeResolution = null;
            if (recovered.discountSettled) {
              setDiscountSettled(true);
              setSuccess(true);
              return;
            }
            setError("The discount changed. Please apply your code again before continuing.");
          } catch {
            entry.freeResolution = null;
            if (active) setRecoveryBlocked(true);
            return;
          }
        }
        if (resolvedService.payment_flow === "direct_payment") {
          const storedIdentity = readPaymentIdentity(
            window.sessionStorage, serviceSlug, resolvedService.id,
          );
          let identity = storedIdentity;
          if (!storedIdentity && resolvedService.booking_mode === "timed") {
            const cleared = await resolveOutstandingTimedCleanups({
              storage: getCleanupStorage(), cleanup: cleanupTimedCheckout, active: () => active,
            });
            if (!active) return;
            setCleanupBlocked(!cleared);
            setCheckingCleanup(false);
            if (!cleared) return;
          }
          if (storedIdentity && resolvedService.booking_mode === "timed") {
            entry.resolution ||= resolveTimedPaymentEntry({
              identity: storedIdentity,
              recover: entry.recover,
              getStatus: getDirectPaymentStatus,
              abandon: abandonTimedPaymentBooking,
              clearIdentity: () => {
                const current = readPaymentIdentity(window.sessionStorage, serviceSlug, resolvedService.id);
                if (current && current.bookingId !== storedIdentity.bookingId) {
                  throw new Error("Another checkout is active. Recover its payment status.");
                }
                clearPaymentIdentity(window.sessionStorage, serviceSlug);
                clearCleanupMarker(getCleanupStorage(), storedIdentity.bookingId);
              },
            });
            identity = await entry.resolution;
          }
          if (!active) return;
          setPaymentIdentity(identity);
        }

        const availableSlots = expectedMode === "timed"
          ? await getAvailableSlots()
          : [];

        if (active) {
          setSlots(availableSlots);
        }
      } catch (loadError) {
        console.error("Failed to load booking service:", loadError);

        if (active) {
          // Availability failures must not masquerade as an empty calendar,
          // and database/provider details must never be shown to customers.
          setError("Appointments could not be loaded. Please try again shortly.");
        }
      } finally {
        if (active) {
          setCheckingCleanup(false);
          setLoading(false);
        }
      }
    }

    loadBookingPage();

    return () => {
      active = false;
    };
  }, [cleanupCheck, expectedMode, serviceSlug]);

  useEffect(() => {
    if (!cleanupBlocked) return undefined;
    const timer = window.setInterval(() => setCleanupCheck((value) => value + 1), 15000);
    return () => window.clearInterval(timer);
  }, [cleanupBlocked]);

  useEffect(() => {
    if (expectedMode !== "timed" || paymentIdentity) return undefined;
    const changed = (event) => { if (isCleanupStorageEvent(event)) setCleanupCheck((value) => value + 1); };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [expectedMode, paymentIdentity]);

  const futureSlots = useMemo(() => timezone ? slots.filter((slot) => !isSlotWithinBookingCutoff(slot, now)) : [], [slots, timezone, now]);

  const uniqueDates = useMemo(
    () => [...new Set(futureSlots.map((slot) => slot.slot_date))],
    [futureSlots],
  );

  const filteredSlots = useMemo(
    () => futureSlots.filter((slot) => slot.slot_date === selectedDate),
    [futureSlots, selectedDate],
  );

  const formattedSelectedDate = useMemo(() => {
    if (!selectedDate) {
      return "";
    }

    return format(new Date(`${selectedDate}T12:00:00`), "EEEE, MMMM d");
  }, [selectedDate]);

  const invalidateDiscountQuote = useCallback(({ clearCode = false, message = "" } = {}) => {
    ++discountRequestRef.current;
    if (clearCode) setDiscountCode("");
    setAppliedDiscountQuote(null);
    setDiscountState(message ? "rejected" : "idle");
    setDiscountMessage(message);
  }, []);

  const handleDiscountCodeChange = useCallback((value) => {
    ++discountRequestRef.current;
    setDiscountCode(value);
    setAppliedDiscountQuote(null);
    setDiscountState("idle");
    setDiscountMessage("");
  }, []);

  const applyDiscountCode = useCallback(async () => {
    if (!service || service.payment_flow !== "direct_payment") return;
    const request = ++discountRequestRef.current;
    const code = discountCode.trim();
    setAppliedDiscountQuote(null);
    if (!code) {
      setDiscountState("idle");
      setDiscountMessage("");
      return;
    }
    setDiscountState("applying");
    setDiscountMessage("");
    try {
      const quote = await quoteDirectPaymentDiscount({
        serviceId: service.id,
        discountCode: code,
      });
      if (request !== discountRequestRef.current) return;
      if (quote.accepted) {
        setDiscountCode(quote.canonical_code);
        setAppliedDiscountQuote(quote);
        setDiscountState("applied");
        return;
      }
      setDiscountState("rejected");
      setDiscountMessage(({ DISCOUNT_SCHEDULED: "This code is not yet valid.", DISCOUNT_EXPIRED: "This code has expired.", DISCOUNT_REDEEMED: "This code has already been redeemed.", DISCOUNT_RESERVED: "This code is temporarily unavailable." })[quote.error_code] || "This code is unavailable.");
    } catch {
      if (request !== discountRequestRef.current) return;
      setDiscountState("rejected");
      setDiscountMessage("This code is unavailable.");
    }
  }, [discountCode, service]);

  async function handleBookingSubmit(formData) {
    if ((expectedMode === "timed" && (loading || cleanupBlocked || paymentIdentity)) || !service || (service.booking_mode === "timed" && (!timezone || !selectedSlot))) {
      return;
    }
    if (service.booking_mode === "timed" && isSlotWithinBookingCutoff(selectedSlot)) {
      setSelectedDate(null);
      setSelectedSlot(null);
      setError("That appointment time is no longer available. Please choose another time.");
      return;
    }
    if (service.category === "tiktok") {
      const tiktokUsername = formData.tiktokUsername.trim().replace(/^@+/, "");
      if (!tiktokUsername) {
        setError("Enter your TikTok username.");
        return;
      }
      if (!/^[a-z0-9._]+$/i.test(tiktokUsername)) {
        setError("Enter a TikTok username using letters, numbers, underscores, or periods.");
        return;
      }
    }

    try {
      setSubmitting(true);
      if (service.booking_mode === "timed" && service.payment_flow === "direct_payment") {
        const cleared = await resolveOutstandingTimedCleanups({ storage: getCleanupStorage(), cleanup: cleanupTimedCheckout });
        if (!cleared) { setCleanupBlocked(true); return; }
      }

      const usesDirectPayment = service.payment_flow === "direct_payment";

      if (!usesDirectPayment) {
        await createBooking({
          serviceId: service.id,
          slotId: selectedSlot?.id || null,
          name: formData.name,
          email: formData.email,
          phone: formData.phone,
          message: formData.message,
        });

        setSuccess(true);
      } else {
        const freeDetails = appliedDiscountQuote?.final_amount_minor === 0;
        const discountRequest = appliedDiscountQuote?.accepted ? {
          serviceId: service.id, slotId: selectedSlot?.id || null,
          name: formData.name, email: formData.email, phone: formData.phone,
          message: formData.message, tiktokUsername: formData.tiktokUsername,
          discountCode: appliedDiscountQuote.canonical_code,
          reviewGuard: appliedDiscountQuote.review_guard,
          freeRequestId: freeDetails ? crypto.randomUUID() : null,
        } : null;
        if (freeDetails) storeFreeDiscountRequest(window.sessionStorage, serviceSlug, discountRequest);
        const creation = appliedDiscountQuote?.accepted
          ? await createDiscountedPendingPaymentBooking(discountRequest)
          : await createPendingPaymentBooking({
            serviceId: service.id, slotId: selectedSlot?.id || null,
            name: formData.name, email: formData.email, phone: formData.phone,
            message: formData.message, tiktokUsername: formData.tiktokUsername,
          });
        if (freeDetails) clearFreeDiscountRequest(window.sessionStorage, serviceSlug);

        if (creation.created === false && creation.code === "PRICE_REVIEW_REQUIRED") {
          invalidateDiscountQuote({
            message: "The discount changed. Please apply your code again before continuing.",
          });
          return;
        }
        if (creation.discountSettled) {
          setDiscountSettled(true);
          setSuccess(true);
          if (selectedSlot) setSlots((previous) => previous.filter((slot) => slot.id !== selectedSlot.id));
          return;
        }
        const { bookingId, paymentAccessToken } = creation;

        const identity = {
          bookingId,
          paymentAccessToken,
          serviceId: service.id,
        };
        storePaymentIdentity(window.sessionStorage, serviceSlug, identity);
        setRecoveredBookingDetails(null);
        setPaymentIdentity(identity);
      }

      if (selectedSlot) {
        setSlots((previousSlots) =>
          previousSlots.filter((slot) => slot.id !== selectedSlot.id)
        );
      }
    } catch (bookingError) {
      console.error("Booking failed:", bookingError);
      if (readFreeDiscountRequest(window.sessionStorage, serviceSlug, service.id)) { setRecoveryBlocked(true); return; }
      const unavailableSlot = service?.booking_mode === "timed" &&
        (bookingError?.code === "23P01" ||
          /(?:slot.*(?:no longer available|already been booked)|appointment(?: time)?(?:.*conflicts?|.*no longer available)|appointment requires at least 24 hours notice)/i.test(
            bookingError.message || "",
          ));
      if (unavailableSlot) {
        try {
          setSlots(await getAvailableSlots());
        } catch {
          // Preserve the authoritative booking error if availability refresh fails.
        }
        setSelectedDate(null);
        setSelectedSlot(null);
        setError("That appointment time is no longer available. Please choose another time.");
        return;
      }
      setError(
        bookingError.message || "Something went wrong while creating the booking.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const handlePaymentVerified = useCallback((status) => {
    if (service?.booking_mode === "timed") {
      // A verified paid booking is already non-restartable. A late callback
      // from an old checkout must never clear a newer booking's credentials.
      if (!status?.paid || status.bookingStatus !== "confirmed" || status.paymentStatus !== "paid") return;
      const current = readPaymentIdentity(window.sessionStorage, serviceSlug, service.id);
      if (current?.bookingId !== paymentIdentity?.bookingId) return;
    }
    clearPaymentIdentity(window.sessionStorage, serviceSlug);
    if (service?.booking_mode === "timed") clearCleanupMarker(getCleanupStorage(), paymentIdentity?.bookingId);
  }, [paymentIdentity?.bookingId, service, serviceSlug]);

  const handleBookingRecovered = useCallback((details) => {
    setBookingFormData({
      name: details.name || "",
      email: details.email || "",
      phone: details.phone || "",
      message: details.message || "", tiktokUsername: details.tiktokUsername || "",
    });
    setRecoveredBookingDetails(details);
  }, []);

  const handleChooseNewAppointment = useCallback(async (attemptId) => {
    const entry = entryRef.current;
    if (service?.booking_mode !== "timed" || service.payment_flow !== "direct_payment") {
      throw new Error("This checkout cannot choose a new appointment.");
    }
    await terminateTimedPaymentCheckout({
      identity: paymentIdentity,
      attemptId,
      abandon: abandonTimedPaymentBooking,
      clearIdentity: () => {
        const current = readPaymentIdentity(window.sessionStorage, serviceSlug, service.id);
        if (current && current.bookingId !== paymentIdentity.bookingId) {
          throw new Error("Another checkout is active. Recover its payment status.");
        }
        clearPaymentIdentity(window.sessionStorage, serviceSlug);
        clearCleanupMarker(getCleanupStorage(), paymentIdentity.bookingId, attemptId);
      },
    });
    if (entryRef.current !== entry) return;
    setLoading(true);
    setPaymentIdentity(null);
    setRecoveredBookingDetails(null);
    setBookingFormData({ name: "", email: "", phone: "", message: "", tiktokUsername: "" });
    invalidateDiscountQuote({ clearCode: true });
    setSelectedDate(null);
    setSelectedSlot(null);
    setSlots([]);
    setSuccess(false);
        setDiscountSettled(false);
    setError("");
    try {
      setSlots(await getAvailableSlots());
    } catch (slotsError) {
      console.error("Failed to refresh available appointments:", slotsError);
      setError("Available appointments could not be refreshed. Please try again shortly.");
    } finally {
      setLoading(false);
    }
  }, [invalidateDiscountQuote, paymentIdentity, service, serviceSlug]);

  if (!loading && !service) {
    return (
      <section className={modal ? "px-4 pb-10 pt-3 text-[#f1e8ca] sm:px-8" : "px-6 pb-24 pt-8 text-[#f1e8ca]"}>
        <div className="mx-auto max-w-3xl rounded-[2rem] border border-white/10 bg-white/[0.04] p-10">
          <h1 id={modal ? "booking-dialog-title" : undefined} className="text-4xl font-light">
            Service unavailable
          </h1>
          <p className="mt-4 text-[#f1e8ca]/70">{error}</p>
          <Link
            to="/services"
            className="mt-8 inline-flex rounded-full border border-[#f1e8ca]/30 px-6 py-3 uppercase tracking-[0.18em]"
          >
            View Services
          </Link>
        </div>
      </section>
    );
  }

  const isTimed = service
    ? service.booking_mode === "timed"
    : expectedMode === "timed";
  const displayTitle = service?.name || "Booking";
  const displayPriceAmount = service?.price_amount;
  const displayCurrency = service?.currency;
  const displayDurationMinutes = service?.duration_minutes;
  const compactVoiceMemoModal = modal && !isTimed;
  const isTikTokReading = service?.category === "tiktok";
  const usesDirectPayment = service?.payment_flow === "direct_payment";
  const showingDirectPayment = (!isTimed || !loading) && usesDirectPayment && paymentIdentity;

  return (
    <div className={modal ? "min-h-0 text-[#f1e8ca]" : "min-h-screen text-[#f1e8ca]"}>
      <section className={modal ? `px-4 pt-3 sm:px-8 ${compactVoiceMemoModal ? "pb-5" : "pb-8"}` : "px-6 pb-12 pt-3"}>
        <div className="mx-auto w-full max-w-7xl">
          <motion.div
            initial={modal ? false : { opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1, ease: [0.22, 1, 0.36, 1] }}
            className="max-w-5xl"
          >
            <p className={`${compactVoiceMemoModal ? "mb-4" : "mb-8"} text-sm font-medium uppercase tracking-[0.35em] text-[#f1e8ca]/65`}>
              {isTimed ? "Reservations" : "Reading Request"}
            </p>

            <h1
              id={modal ? "booking-dialog-title" : undefined}
              className={modal ? "max-w-5xl pr-14 text-4xl font-light leading-[1.05] text-[#f1e8ca] sm:text-5xl md:text-6xl" : "max-w-5xl text-5xl font-light leading-[1.05] text-[#f1e8ca] md:text-7xl"}
            >
              {displayTitle}
            </h1>

            <div className={`${compactVoiceMemoModal ? "mt-4" : "mt-8"} flex min-h-7 flex-wrap items-center gap-4 text-xl text-[#f1e8ca]/80`}>
              <span>
                {displayPriceAmount != null && displayCurrency
                  ? formatPrice(displayPriceAmount, displayCurrency)
                  : ""}
              </span>
              <span>
                {displayDurationMinutes
                  ? `${displayDurationMinutes} minutes`
                  : ""}
              </span>
            </div>

            {!isTikTokReading && <div className={modal ? `${compactVoiceMemoModal ? "mt-5" : "mt-8"} max-w-4xl text-lg leading-[1.8] text-[#f1e8ca]/88 md:text-xl` : "mt-8 max-w-4xl text-xl leading-[2] text-[#f1e8ca]/88 md:text-2xl"}>
              <p>
                {isTimed
                  ? "Select a date and time from the shared availability calendar."
                  : "Share your contact details and the topic you would like Amanda to explore. No appointment is required."}
              </p>
            </div>}
          </motion.div>
        </div>
      </section>

      <section className={modal ? "px-4 pb-10 sm:px-8 sm:pb-12" : "px-6 pb-24"}>
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-10">
          {recoveryBlocked && <div role="alert" className="text-center"><p>We are checking your previous booking. Please retry before making another booking.</p><button type="button" className="admin-button-secondary" onClick={() => setCleanupCheck((value) => value + 1)}>Check booking</button></div>}
          {loading && isTimed && <p role="status" className="text-center text-[#f1e8ca]/70">Loading booking...</p>}
          {cleanupBlocked && isTimed && <div role="status" className="text-center text-[#f1e8ca]/70">
            <p>We’re checking a previous booking session before showing new availability.</p>
            <button
              type="button"
              disabled={checkingCleanup}
              onClick={() => {
                setCheckingCleanup(true);
                setCleanupCheck((value) => value + 1);
              }}
              className="mx-auto mt-4 inline-flex min-h-11 items-center justify-center rounded-full border border-[#f1e8ca]/35 bg-[#f1e8ca]/10 px-5 py-2 text-sm text-[#f1e8ca] transition hover:border-[#f1e8ca]/60 hover:bg-[#f1e8ca]/18 disabled:cursor-wait disabled:opacity-60"
            >
              {checkingCleanup ? "Checking…" : "Check previous checkout"}
            </button>
          </div>}
          {showingDirectPayment && (
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 sm:gap-5">
              <BookingRequestSummary details={recoveredBookingDetails || {}} />
              <SquareCardPayment
                bookingId={paymentIdentity.bookingId}
                paymentAccessToken={paymentIdentity.paymentAccessToken}
                service={service}
                onBookingRecovered={handleBookingRecovered}
                onPaymentVerified={handlePaymentVerified}
                onChooseNewAppointment={isTimed ? handleChooseNewAppointment : undefined}
              />
            </div>
          )}

          {!loading && isTimed && !showingDirectPayment && !cleanupBlocked && !recoveryBlocked && (
            <>
              <DateSelector
                todayDate={today}
                loading={loading}
                availableDates={uniqueDates}
                selectedDate={selectedDate}
                onSelectDate={(date) => {
                  setSelectedDate(date);
                  setSelectedSlot(null);
                  setSuccess(false);
        setDiscountSettled(false);
                  setError("");
                  if (!appliedDiscountQuote?.gift) invalidateDiscountQuote({ clearCode: true });
                }}
              />

              {selectedDate && (
                <div className="mx-auto flex w-full max-w-5xl flex-col gap-10">
                  <div className="text-left">
                    <p className="mb-3 text-xs uppercase tracking-[0.28em] text-[#f1e8ca]/45">
                      Selected Date
                    </p>
                    <h2 className="text-3xl font-light text-[#f1e8ca] sm:text-4xl">
                      {formattedSelectedDate}
                    </h2>
                    <p className="mt-3 text-sm text-[#f1e8ca]/70">
                      All appointment times are shown in Central Time (CT).
                    </p>
                  </div>

                  <TimeSlotPicker
                    slots={filteredSlots}
                    selectedSlot={selectedSlot}
                    onSelectSlot={(slot) => {
                      setSelectedSlot(slot);
                      setSuccess(false);
        setDiscountSettled(false);
                      setError("");
                    }}
                  />

                  {selectedSlot && !isSlotWithinBookingCutoff(selectedSlot, now) && !success && (
                    <BookingForm
                      service={service}
                      selectedSlot={selectedSlot}
                      onSubmit={handleBookingSubmit}
                      onCancel={() => {
                        setSelectedSlot(null);
                        setSuccess(false);
        setDiscountSettled(false);
                        if (!appliedDiscountQuote?.gift) invalidateDiscountQuote({ clearCode: true });
                      }}
                      loading={submitting}
                      showDiscountCode={usesDirectPayment && !isTikTokReading}
                      discountCode={discountCode}
                      appliedDiscountQuote={appliedDiscountQuote}
                      discountState={discountState}
                      discountMessage={discountMessage}
                      onDiscountCodeChange={handleDiscountCodeChange}
                      onApplyDiscount={applyDiscountCode}
                      onRemoveDiscount={() => invalidateDiscountQuote({ clearCode: true })}
                      submitLabel={usesDirectPayment ? (appliedDiscountQuote?.final_amount_minor === 0 ? "Confirm booking" : "Continue to payment") : undefined}
                      formData={bookingFormData}
                      onFormDataChange={setBookingFormData}
                    />
                  )}

                  {success && <BookingSuccess service={service} discountSettled={discountSettled} />}
                </div>
              )}
            </>
          )}

          {!isTimed && !showingDirectPayment && !recoveryBlocked && (
            <div className={`mx-auto flex w-full max-w-5xl flex-col ${paymentIdentity ? "gap-4 sm:gap-5" : "gap-6 sm:gap-7"}`}>
              {success ? (
                <BookingSuccess service={service} discountSettled={discountSettled} />
              ) : (
                <>
                  <BookingForm
                      service={service}
                      bookingMode={expectedMode}
                      onSubmit={handleBookingSubmit}
                      loading={submitting}
                      disabled={loading || !service}
                      animateOnMount={false}
                      showDiscountCode={usesDirectPayment && !isTikTokReading}
                      discountCode={discountCode}
                      appliedDiscountQuote={appliedDiscountQuote}
                      discountState={discountState}
                      discountMessage={discountMessage}
                      onDiscountCodeChange={handleDiscountCodeChange}
                      onApplyDiscount={applyDiscountCode}
                      onRemoveDiscount={() => invalidateDiscountQuote({ clearCode: true })}
                      isTikTokReading={isTikTokReading}
                      submitLabel={
                        service?.payment_flow === "direct_payment"
                          ? (appliedDiscountQuote?.final_amount_minor === 0 ? "Confirm booking" : "Continue to payment")
                          : undefined
                      }
                      formData={bookingFormData}
                      onFormDataChange={setBookingFormData}
                    />
                </>
              )}
            </div>
          )}

          {error && service && (
            <p className="mx-auto w-full max-w-5xl rounded-xl border border-red-200/20 bg-red-950/10 px-5 py-4 text-red-100">
              {error}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
