import { PDFDocument, StandardFonts } from "pdf-lib";

/** Builds a small real PDF. Each string is the text of one page (Latin text only: standard fonts). */
export async function makePdf(pages: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = doc.addPage([595, 842]);
    let y = 780;
    // wrap by hand: pdf-lib does not wrap text itself
    const words = text.split(" ");
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, 11) > 480) {
        page.drawText(line, { x: 50, y, size: 11, font });
        y -= 16;
        line = w;
      } else line = next;
    }
    if (line) page.drawText(line, { x: 50, y, size: 11, font });
  }
  return Buffer.from(await doc.save());
}

/** A valid PDF with a blank page: no text, like a scan. */
export const makeBlankPdf = async () => makePdf([""]);
