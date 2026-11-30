import { createClient } from "npm:@supabase/supabase-js@2";
import { certificatePdf } from "./certificate.ts";
import {
  bookingFromEmail,
  bookingReplyToEmail,
  resendApiKey,
} from "../process-booking-emails/config.ts";

Deno.serve(async (request) => {
  const secret = Deno.env.get("EMAIL_PROCESSOR_SECRET");
  if (
    request.method !== "POST" ||
    !secret ||
    request.headers.get("X-Email-Processor-Secret") !== secret
  )
    return new Response(null, { status: 403 });
  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  for (let index = 0; index < 10; index++) {
    const { data: job, error } = await db.rpc("claim_gift_delivery");
    if (error) return new Response(null, { status: 503 });
    if (!job) break;
    let providerId = null;
    try {
      const bytes = await certificatePdf(job);
      const content = btoa(
        Array.from(bytes, (b) => String.fromCharCode(b)).join(""),
      );
      const result = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + resendApiKey,
          "Idempotency-Key": "gift-" + job.id,
        },
        body: JSON.stringify({
          from: bookingFromEmail,
          to: [job.email],
          reply_to: bookingReplyToEmail,
          subject: "Your Amanda Beach gift certificate",
          text: "Your printable gift certificate is attached. You can print it or forward it to the recipient.",
          attachments: [
            { filename: "Amanda-Beach-Gift-Certificate.pdf", content },
          ],
        }),
      });
      if (result.ok) providerId = (await result.json()).id;
    } catch {
      providerId=null;
    } finally {
      const saved = await db.rpc("finish_gift_delivery", {
        p_id: job.id,
        p_lease: job.lease,
        p_provider_id: providerId,
      });
      if (saved.error) return new Response(null, { status: 503 });
    }
  }
  return Response.json({ processed: true });
});
