import { createClient } from "npm:@supabase/supabase-js@2";
import { certificatePdf } from "../gift-delivery/certificate.ts";
Deno.serve(async (req) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Cache-Control": "no-store",
  };
  if (req.method === "OPTIONS") return new Response(null, { headers });
  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    {
      global: {
        headers: { Authorization: req.headers.get("authorization") || "" },
      },
    },
  );
  const { data, error } = await db.rpc("admin_gift_pdf", {
    p_id: (await req.json()).id,
  });
  if (error || !data) return new Response(null, { status: 403, headers });
  return new Response(Uint8Array.from(await certificatePdf(data)).buffer, {
    headers: { ...headers, "Content-Type": "application/pdf" },
  });
});
