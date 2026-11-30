import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") || "";
  const allowed = [
    "https://reachamandabeach.com",
    "https://www.reachamandabeach.com",
  ];
  if (Deno.env.get("SQUARE_ENVIRONMENT") === "sandbox")
    allowed.push("http://localhost:5173");
  if (!allowed.includes(origin)) return new Response(null, { status: 403 });
  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
  const reply = (body: unknown, status = 200) =>
    Response.json(body, { headers, status });
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return reply({}, 405);
  const environment = Deno.env.get("SQUARE_ENVIRONMENT");
  const location = Deno.env.get("SQUARE_LOCATION_ID");
  const access = Deno.env.get("SQUARE_ACCESS_TOKEN");
  if (
    !environment ||
    !["production", "sandbox"].includes(environment) ||
    !location ||
    !access
  )
    return reply({ error: "Checkout unavailable" }, 503);
  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  try {
    const p = await request.json();
    const identity = { p_request: p.requestId, p_token: p.token };
    if (p.action === "start") {
      const { error } = await db.rpc("start_gift_purchase", {
        ...identity,
        p_service: p.service,
        p_price: p.price,
        p_details: p.details,
      });
      return error
        ? reply({ error: "Review the current service and price." }, 409)
        : reply({ ready: true });
    }
    if (p.action === "cancel_reserved") {
      const { data, error } = await db.rpc("cancel_reserved_gift", identity);
      return error || !data
        ? reply({ error: "Check payment status." }, 409)
        : reply({ cancelled: true });
    }
    if (!["status", "submit"].includes(p.action)) return reply({}, 400);
    const submit = p.action === "submit";
    if (
      submit &&
      (typeof p.source !== "string" ||
        !p.source.length ||
        p.source.length > 2048)
    )
      return reply({}, 400);
    const { data: attempt, error } = await db.rpc("gift_attempt", {
      ...identity,
      p_location: submit ? location : null,
    });
    if (error)
      return reply(
        { error: "Checkout unavailable. Check payment status." },
        409,
      );
    if (!submit) return reply(attempt);
    const host =
      environment === "sandbox"
        ? "connect.squareupsandbox.com"
        : "connect.squareup.com";
    const response = await fetch("https://" + host + "/v2/payments", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + access,
        "Square-Version": "2026-08-19",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        source_id: p.source,
        idempotency_key: "gift-" + p.requestId,
        reference_id: "G-" + p.requestId,
        autocomplete: true,
        location_id: location,
        amount_money: { amount: attempt.amount, currency: attempt.currency },
      }),
    });
    const result = await response.json();
    if (
      !response.ok &&
      response.status === 400 &&
      result.errors?.some(
        (e: { category: string }) => e.category === "PAYMENT_METHOD_ERROR",
      )
    ) {
      const failed = await db.rpc("gift_attempt_failed", {
        p_request: p.requestId,
      });
      if (!failed.error) return reply({ status: "failed" });
    }
    const payment = result.payment;
    if (!response.ok || !payment || payment.reference_id !== "G-" + p.requestId)
      return reply({ status: "verifying" }, 202);
    const recorded = await db.rpc("record_gift_payment", {
      p_request: p.requestId,
      p_payment: payment.id,
      p_location: payment.location_id,
      p_amount: payment.amount_money?.amount,
      p_currency: payment.amount_money?.currency,
      p_status: payment.status,
      p_paid_at: payment.updated_at || payment.created_at,
    });
    if (recorded.error || !recorded.data)
      return reply({ status: "verifying" }, 202);
    return reply({ status: payment.status.toLowerCase() });
  } catch {
    return reply({ error: "Check payment status before trying again." }, 503);
  }
});
