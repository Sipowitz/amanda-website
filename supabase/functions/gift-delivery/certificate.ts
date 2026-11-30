import { PDFDocument, PDFFont, rgb, PDFString } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";

// Shared by purchaser attachments and authenticated admin downloads.
const fontFiles = Promise.all(
  ["CertificateSerif-Regular.ttf", "CertificateSerif-Italic.ttf", "Inter-Regular.ttf"].map(
    (name) => Deno.readFile(new URL(`./fonts/${name}`, import.meta.url)),
  ),
);
const cream = rgb(241 / 255, 232 / 255, 202 / 255);
const paper = rgb(0.985, 0.977, 0.945);
const sage = rgb(158 / 255, 189 / 255, 158 / 255);
const ink = rgb(0.23, 0.33, 0.25);
const pale = rgb(0.93, 0.95, 0.9);
const width = (210 * 72) / 25.4,
  height = (148 * 72) / 25.4;

function wrap(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const next = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) {
        line = next;
        continue;
      }
      if (line) {
        lines.push(line);
        line = "";
      }
      // Only split an unbroken token that cannot fit an entire line.
      for (const character of word) {
        if (font.widthOfTextAtSize(line + character, size) > maxWidth && line) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}
function fit(
  text: string,
  font: PDFFont,
  preferred: number,
  maxWidth: number,
  maxHeight: number,
) {
  let size = preferred,
    lines = wrap(text, font, size, maxWidth);
  while (lines.length * size * 1.18 > maxHeight && size > 5) {
    size -= 0.25;
    lines = wrap(text, font, size, maxWidth);
  }
  return { size, lines };
}
export async function certificatePdf(gift: {
  service_name_snapshot: string;
  recipient_name?: string;
  personal_message?: string;
  code: string;
}) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.registerFontkit(fontkit);
  const files = await fontFiles;
  const [serif, italic, sans] = await Promise.all(
    files.map((bytes, index) => pdf.embedFont(bytes, { subset: index !== 2 })),
  );
  const page = pdf.addPage([width, height]);
  pdf.setTitle("Amanda Beach Gift Certificate");
  pdf.setAuthor("Amanda Beach");
  function centered(
    text: string,
    y: number,
    size: number,
    font = serif,
    color = ink,
  ) {
    page.drawText(text, {
      x: (width - font.widthOfTextAtSize(text, size)) / 2,
      y,
      size,
      font,
      color,
    });
  }
  function spaced(
    text: string,
    y: number,
    size: number,
    spacing: number,
    color = ink,
  ) {
    const total =
      sans.widthOfTextAtSize(text, size) + (text.length - 1) * spacing;
    let x = (width - total) / 2;
    for (const char of text) {
      page.drawText(char, { x, y, size, font: sans, color });
      x += sans.widthOfTextAtSize(char, size) + spacing;
    }
  }
  function rule(y: number, length: number) {
    page.drawLine({
      start: { x: (width - length) / 2, y },
      end: { x: (width + length) / 2, y },
      thickness: 0.45,
      color: sage,
    });
  }
  function rounded(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    color: typeof ink,
    borderColor?: typeof ink,
  ) {
    if (borderColor) {
      rounded(x, y, w, h, r, borderColor);
      rounded(x + 0.5, y + 0.5, w - 1, h - 1, r - 0.5, color);
      return;
    }
    // Four vector circles and rectangles make a crisp rounded panel.
    page.drawRectangle({ x: x + r, y, width: w - 2 * r, height: h, color });
    page.drawRectangle({ x, y: y + r, width: w, height: h - 2 * r, color });
    for (const cx of [x + r, x + w - r])
      for (const cy of [y + r, y + h - r])
        page.drawCircle({ x: cx, y: cy, size: r, color });
  }
  page.drawRectangle({ x: 0, y: 0, width, height, color: paper });
  for (const inset of [17, 21])
    page.drawRectangle({
      x: inset,
      y: inset,
      width: width - 2 * inset,
      height: height - 2 * inset,
      borderWidth: inset === 17 ? 0.65 : 0.3,
      borderColor: sage,
    });
  // Small corner accents echo the website's understated green atmosphere.
  for (const x of [28, width - 28])
    for (const y of [28, height - 28])
      page.drawCircle({ x, y, size: 2, color: sage, opacity: 0.65 });
  spaced("AMANDA BEACH", height - 45, 8, 2.5);
  centered("Gift Certificate", height - 84, 34);
  spaced("A READING WITH AMANDA", height - 105, 7.5, 1.8);
  rule(height - 116, 84);
  const name = gift.recipient_name?.trim(),
    message = gift.personal_message?.trim();
  const personalTop = height - 119,
    personalBottom = 217;
  const available = personalTop - personalBottom;
  if (name || message) {
    let scale = 1;
    let nameLines = name ? wrap(name, serif, 21, width - 100) : [];
    let messageLines = message ? wrap(message, italic, 11, width - 100) : [];
    const blockHeight = () =>
      (name ? 24 + nameLines.length * 21 * scale * 1.18 : 0) +
      (name && message ? 10 : 0) +
      messageLines.length * 11 * scale * 1.18;
    while (blockHeight() > available && scale > 0.3) {
      scale -= 0.01;
      nameLines = name ? wrap(name, serif, 21 * scale, width - 100) : [];
      messageLines = message
        ? wrap(message, italic, 11 * scale, width - 100)
        : [];
    }
    let y = personalTop - (available - blockHeight()) / 2;
    if (name) {
      centered("A Gift for", y, 9, italic);
      y -= 24;
      for (const line of nameLines) {
        centered(line, y, 21 * scale);
        y -= 21 * scale * 1.18;
      }
    }
    if (message) {
      if (name) {
        rule(y + 2, 38);
        y -= 10;
      }
      for (const line of messageLines) {
        centered(line, y, 11 * scale, italic);
        y -= 11 * scale * 1.18;
      }
    }
  }
  const bannerOffset = !name && !message ? 20 : 0,
    redemptionOffset = !name && !message ? 10 : 0;
  rounded(42, 151 + bannerOffset, width - 84, 59, 7, sage);
  rounded(44, 153 + bannerOffset, width - 88, 55, 5, rgb(0.4, 0.52, 0.4));
  centered("THIS CERTIFICATE IS FOR A", 194 + bannerOffset, 7, sans, cream);
  const service = fit(gift.service_name_snapshot, serif, 22, width - 112, 31);
  let serviceY = 166 + bannerOffset + (service.lines.length === 1 ? 0 : 13);
  for (const line of service.lines) {
    centered(line, serviceY, service.size, serif, cream);
    serviceY -= service.size * 1.18;
  }
  const mid = width / 2 - 12;
  page.drawLine({
    start: { x: mid, y: 65 + redemptionOffset },
    end: { x: mid, y: 142 + redemptionOffset },
    color: sage,
    thickness: 0.45,
  });
  page.drawText("Redemption Code", {
    x: 45,
    y: 135 + redemptionOffset,
    size: 12,
    font: serif,
    color: ink,
  });
  rounded(44, 87 + redemptionOffset, mid - 59, 32, 4, pale, sage);
  const codeSize = Math.min(
    15,
    (mid - 78) / sans.widthOfTextAtSize(gift.code, 1),
  );
  page.drawText(gift.code, {
    x: 44 + (mid - 59 - sans.widthOfTextAtSize(gift.code, codeSize)) / 2,
    y: 99 + redemptionOffset,
    size: codeSize,
    font: sans,
    color: ink,
  });
  const right = mid + 18;
  page.drawText("How to Redeem", {
    x: right,
    y: 135 + redemptionOffset,
    size: 12,
    font: serif,
    color: ink,
  });
  const url = "https://reachamandabeach.com/gift-certificates";
  const steps = [
    "Visit reachamandabeach.com/gift-certificates",
    "Enter your redemption code.",
    "Follow the instructions to book your reading.",
  ];
  let y = 118 + redemptionOffset;
  for (const [index, text] of steps.entries()) {
    page.drawCircle({ x: right + 4, y: y + 2, size: 5.5, color: sage });
    page.drawText(String(index + 1), {
      x: right + 2,
      y: y - 0.5,
      size: 6,
      font: sans,
      color: ink,
    });
    const lines = wrap(text, sans, 7.1, width - right - 59);
    for (const line of lines) {
      page.drawText(line, {
        x: right + 16,
        y,
        size: 7.1,
        font: sans,
        color: ink,
      });
      y -= 9;
    }
    if (index === 0) {
      const link = pdf.context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [right + 14, y, width - 42, 128 + redemptionOffset],
        Border: [0, 0, 0],
        A: { Type: "Action", S: "URI", URI: PDFString.of(url) },
      });
      page.node.addAnnot(pdf.context.register(link));
    }
    y -= 5;
  }
  rule(55, width - 130);
  spaced("THIS GIFT CERTIFICATE HAS NO EXPIRY", 40, 6.8, 1.2);
  centered("Transferable · Valid for one use", 28, 7, sans);
  return await pdf.save();
}
