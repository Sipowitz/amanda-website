import { PDFDocument } from "npm:pdf-lib@1.17.1";
import assert from "node:assert/strict";

Deno.test(
  "delivery retries the same Resend key with a printable PDF attachment",
  async () => {
    const originalFetch = globalThis.fetch,
      serve = Deno.serve;
    let handler: (request: Request) => Promise<Response>;
    const job = {
      id: "job",
      lease: "lease",
      email: "purchaser@example.test",
      code: "GIFT-" + "D".repeat(32),
      service_name_snapshot: "Reading",
      recipient_name: "Recipient",
      personal_message: "Enjoy your reading.",
    };
    let sends = 0,
      claimed = false;
    const outcomes: unknown[] = [];
    const vars = {
      SUPABASE_URL: "http://localhost:54321",
      SUPABASE_SERVICE_ROLE_KEY: "test",
      BOOKING_FROM_EMAIL: "person@example.test",
      BOOKING_REPLY_TO_EMAIL: "person@example.test",
      SITE_URL: "http://localhost",
      EMAIL_PROCESSOR_SECRET: "test",
      RESEND_API_KEY: "test",
    };
    for (const [key, value] of Object.entries(vars)) Deno.env.set(key, value);
    Deno.serve = ((fn: typeof handler) => {
      handler = fn;
    }) as typeof Deno.serve;
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      if (req.url.endsWith("/claim_gift_delivery")) {
        const result = claimed ? null : job;
        claimed = true;
        return Response.json(result);
      }
      if (req.url.endsWith("/finish_gift_delivery")) {
        outcomes.push((await req.json()).p_provider_id);
        return Response.json(null);
      }
      assert.equal(req.url, "https://api.resend.com/emails");
      const body = await req.json();
      assert.deepEqual(body.to, [job.email]);
      assert.equal(req.headers.get("Idempotency-Key"), "gift-job");
      const pdf = await PDFDocument.load(
        Uint8Array.from(atob(body.attachments[0].content), (c) =>
          c.charCodeAt(0),
        ),
      );
      assert.equal(pdf.getPageCount(), 1);
      sends++;
      return sends === 1
        ? Response.json({}, { status: 503 })
        : Response.json({ id: "delivered" });
    };
    try {
      await import("../supabase/functions/gift-delivery/index.ts");
      for (let i = 0; i < 2; i++) {
        claimed = false;
        await handler!(
          new Request("http://localhost", {
            method: "POST",
            headers: { "X-Email-Processor-Secret": "test" },
          }),
        );
      }
      assert.equal(sends, 2);
      assert.deepEqual(outcomes, [null, "delivered"]);
    } finally {
      globalThis.fetch = originalFetch;
      Deno.serve = serve;
    }
  },
);
