export const paymentMethods = {
  square: "Square",
  paypal: "PayPal",
  venmo: "Venmo",
  cash_app: "Cash App",
  zelle: "Zelle",
  cash: "Cash",
  other: "Other",
  complimentary: "Complimentary",
};
export const giftStatus = (certificate) =>
  certificate.booking_id ? "redeemed" : certificate.state;
export const statusLabels = {
  active: "Available",
  redeemed: "Redeemed",
  blocked: "On hold",
  revoked: "Revoked",
};
export const money = (minor) =>
  (Number(minor || 0) / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
export function changeIssuePayment(form, change, price) {
  const next = { ...form, ...change };
  if ("amount" in change) next.amountEdited = true;
  if (next.method === "complimentary") {
    if (form.method !== "complimentary") next.paidAmount = form.amount;
    next.amount = "0.00";
  } else if (form.method === "complimentary") {
    next.amount =
      form.amountEdited && form.paidAmount != null
        ? form.paidAmount
        : (price / 100).toFixed(2);
  } else if ("service" in change && !form.amountEdited) {
    next.amount = (price / 100).toFixed(2);
    next.amountEdited = false;
  }
  return next;
}
