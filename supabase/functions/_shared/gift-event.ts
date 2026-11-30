import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
export async function giftEvent(
  db: SupabaseClient,
  event: any,
  location: string,
) {
  const object = event.data?.object;
  const kind = event.type.split(".")[0];
  const entry = object?.[kind];
  if (!entry || entry.location_id !== location) return false;
  let result;
  if (kind === "payment") {
    if (
      !/^G-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        entry.reference_id || "",
      )
    )
      return false;
    result = await db.rpc("record_gift_payment", {
      p_request: entry.reference_id.slice(2),
      p_location: location,
      p_payment: entry.id,
      p_currency: entry.amount_money.currency,
      p_amount: entry.amount_money.amount,
      p_status: entry.status,
      p_paid_at:entry.updated_at || event.created_at,
    });
  } else {
    result = await db.rpc("gift_adjustment", {
      p_payment: entry.payment_id || entry.disputed_payment?.payment_id,
      p_location: location,
      p_object: entry.id,
      p_kind: kind,
      p_state: entry.status || entry.state,
      p_effective_at:entry.updated_at || event.created_at,
      p_currency: entry.amount_money.currency,
      p_amount: entry.amount_money.amount,
    });
  }
  if (result.error) throw result.error;
  return result.data;
}
