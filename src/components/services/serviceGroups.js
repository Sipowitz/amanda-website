export function getServiceGroups(services) {
  return [
    { id: "tiktok-readings", title: "Live Readings", services: services.filter((service) => service.category === "tiktok") },
    { id: "voice-memo-readings", title: "Voice Memo Readings", description: "Receive a personal recorded reading, with no appointment needed.", services: services.filter((service) => (service.category || (service.booking_mode === "timed" ? "live" : "voice_memo")) === "voice_memo") },
    { id: "live-readings", title: "Personal Readings", description: "Book a personal, one-to-one reading at a time that suits you.", services: services.filter((service) => (service.category || (service.booking_mode === "timed" ? "live" : "voice_memo")) === "live") },
  ].filter((group) => group.services.length > 0);
}
