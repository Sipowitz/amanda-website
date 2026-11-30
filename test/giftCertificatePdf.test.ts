import assert from "node:assert/strict";
import { PDFDocument } from "npm:pdf-lib@1.17.1";
import { certificatePdf } from "../supabase/functions/gift-delivery/certificate.ts";
Deno.test(
  "shared certificate renderer produces one linked A5 landscape page for normal, long and absent personalisation",
  async () => {
    for (const gift of [
      {
        code: "GC-ABCD-2345",
        service_name_snapshot: "Private Reading",
        recipient_name: "Elizabeth",
        personal_message: "With love and warm wishes.",
      },
      {
        code: "GIFT-0123456789ABCDEF0123456789ABCDEF",
        service_name_snapshot:
          "A Personal One-to-One Reading with Amanda — A Time for Reflection and New Possibilities",
        recipient_name: "Alexandra Catherine and Christopher James",
        personal_message:
          "May this reading bring a moment of peace and a fresh perspective. ".repeat(
            8,
          ),
      },
      { code: "GC-EFGH-6789", service_name_snapshot: "Voice Memo Reading" },
    ]) {
      const pdf = await PDFDocument.load(await certificatePdf(gift));
      assert.equal(pdf.getPageCount(), 1);
      const page = pdf.getPage(0);
      assert.ok(Math.abs(page.getWidth() - (210 * 72) / 25.4) < 0.01);
      assert.ok(Math.abs(page.getHeight() - (148 * 72) / 25.4) < 0.01);
      assert.equal(page.node.Annots()?.size(), 1);
    }
  },
);
