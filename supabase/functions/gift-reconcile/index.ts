import { createClient } from "npm:@supabase/supabase-js@2";
import { giftEvent } from "../_shared/gift-event.ts";
Deno.serve(async (req) => {
  const secret = Deno.env.get("GIFT_RECONCILE_SECRET") || Deno.env.get("EMAIL_PROCESSOR_SECRET");
  if (
    req.method !== "POST" ||
    !secret ||
    req.headers.get("X-Reconcile-Secret") !== secret
  )
    return new Response(null, { status: 403 });
  const merchant = Deno.env.get("SQUARE_MERCHANT_ID"),
    location = Deno.env.get("SQUARE_LOCATION_ID"),
    env = Deno.env.get("SQUARE_ENVIRONMENT");
  if (!location || !merchant || !["production", "sandbox"].includes(env || ""))
    return new Response(null, { status: 503 });
  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const host =
    env === "sandbox" ? "connect.squareupsandbox.com" : "connect.squareup.com";
  const filter = {
    event_types: [
      "payment.created",
      "payment.updated",
      "refund.created",
      "refund.updated",
      "dispute.created",
      "dispute.state.updated",
    ],
    created_at: {
      start_at: new Date(Date.now() - 6 * 86400000).toISOString(),
      end_at: new Date().toISOString(),
    },
  };
  let cursor: string | undefined;
  do {
    const response: Response = await fetch("https://" + host + "/v2/events", {
      method: "POST",
      headers: {
        Authorization:
          "Bearer " +
          (Deno.env.get("SQUARE_EVENTS_ACCESS_TOKEN") ||
            Deno.env.get("SQUARE_ACCESS_TOKEN")),
        "Square-Version": "2026-08-19",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: { filter, sort: { field: "CREATED_AT", order: "ASC" } },
        cursor,
      }),
    });
    if (!response.ok)
      return new Response("Square reconciliation unavailable", { status: 503 });
    const page = await response.json();
    for (const event of page.events || [])
      if (event.merchant_id === merchant) await giftEvent(db, event, location);
    cursor = page.cursor;
  } while (cursor);
  return Response.json({ reconciled: true });
});
