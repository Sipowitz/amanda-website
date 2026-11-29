const key = (slug) => `amanda:free-discount:${slug}`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function readFreeDiscountRequest(storage, slug, serviceId) {
  try {
    const value = JSON.parse(storage.getItem(key(slug)) || "null");
    if (!value) return null;
    if (value.serviceId !== serviceId || !uuid.test(value.freeRequestId || "") || !/^[0-9a-f]{64}$/.test(value.reviewGuard || "") || typeof value.discountCode !== "string" || typeof value.name !== "string" || typeof value.email !== "string") throw new Error("Invalid recovery request");
    return value;
  } catch {
    storage.removeItem(key(slug));
    return null;
  }
}

export function storeFreeDiscountRequest(storage, slug, request) {
  storage.setItem(key(slug), JSON.stringify(request));
}

export function clearFreeDiscountRequest(storage, slug) {
  storage.removeItem(key(slug));
}
