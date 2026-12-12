import { extractText, getDocumentProxy } from "unpdf";
import { PermanentError } from "./errors.js";

/** Plain text of each page, in order. Pages with no text come back as empty strings. */
export async function extractPages(file: Buffer): Promise<string[]> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(file)); // copy: pdf.js may take ownership of the buffer
    const { text } = await extractText(pdf, { mergePages: false });
    return text;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/password/i.test(message)) throw new PermanentError("This PDF is password protected.");
    throw new PermanentError(`Could not read this PDF: ${message.slice(0, 200)}`);
  }
}

/** Real PDFs start with %PDF-. The browser's content type is not trusted. */
export const looksLikePdf = (buf: Buffer): boolean => buf.length > 8 && buf.subarray(0, 5).toString("latin1") === "%PDF-";
