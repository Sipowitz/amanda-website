import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

export async function certificatePdf(gift: {
  service_name_snapshot: string;
  recipient_name?: string;
  personal_message?: string;
  code: string;
}) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const title = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const green = rgb(0.12, 0.23, 0.17),
    cream = rgb(0.97, 0.95, 0.87);
  const supported = new Set(body.getCharacterSet());
  const printable = (value: string) =>
    Array.from(value.normalize("NFKC"))
      .map((c) => (supported.has(c.codePointAt(0)!) ? c : " "))
      .join("");
  let page = pdf.addPage([612, 792]),
    y = 0;
  function decorate() {
    page.drawRectangle({ x: 0, y: 0, width: 612, height: 792, color: cream });
    page.drawRectangle({
      x: 27,
      y: 27,
      width: 558,
      height: 738,
      borderColor: green,
      borderWidth: 1,
    });
    y = 713;
  }
  function lines(text: string, size: number, font = body) {
    for (const paragraph of text.split(/\r?\n/)) {
      let line = "";
      const flush = () => {
        if (y < 72) {
          page = pdf.addPage([612, 792]);
          decorate();
        }
        page.drawText(line, { x: 54, y, font, size, color: green });
        y -= size * 1.45;
        line = "";
      };
      for (const c of printable(paragraph)) {
        if (font.widthOfTextAtSize(line + c, size) > 500) flush();
        line += c;
      }
      flush();
    }
  }
  decorate();
  lines("Amanda Beach", 22, title);
  y -= 24;
  lines("Gift Certificate", 40, title);
  y -= 18;
  lines(gift.service_name_snapshot, 26);
  if (gift.recipient_name) lines("For " + gift.recipient_name, 19);
  if (gift.personal_message) {
    y -= 18;
    lines(gift.personal_message, 14);
  }
  y -= 25;
  lines(gift.code, 15);
  lines(
    "Visit reachamandabeach.com/gift-certificates and enter your code under Redeem a certificate to book your service. Transferable. Single use. No expiry.",
    13,
  );
  return await pdf.save();
}
