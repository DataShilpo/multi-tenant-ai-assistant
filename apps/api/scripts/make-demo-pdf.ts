// Writes demo/acme-handbook.pdf: a small made-up company handbook used by the demo and the evaluation.
// Run: npx tsx scripts/make-demo-pdf.ts
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { makePdf } from "../tests/pdf.js";

const pages = [
  "Returns and refunds. You can return any unused item within 30 days of delivery for a full refund. Items must be in their original packaging. Refunds are paid back to the original payment method within 5 business days after we receive the item. Digital products such as gift cards and e-books cannot be returned. Return shipping is free for damaged or wrong items; otherwise the customer pays the return shipping cost.",
  "Shipping. Orders placed before 2 PM on a working day are packed the same day. Delivery inside Dhaka takes 1 to 2 days and delivery to other districts takes 3 to 5 days. Standard shipping costs 60 taka inside Dhaka and 120 taka elsewhere. Orders above 3000 taka ship free. We do not ship outside Bangladesh at the moment. You receive a tracking number by SMS once the parcel leaves our warehouse.",
  "Support and contact. Our support team is available from 9 AM to 6 PM, Saturday to Thursday, and closed on Fridays and public holidays. Email support@acme-shop.example or call 09600 000000. Live chat replies within 10 minutes during working hours. For urgent delivery problems, mention your order number at the start of the message so we can find it quickly.",
  "Warranty and payments. Electronics carry a 12 month warranty from the delivery date that covers manufacturing defects but not water damage or drops. Keep the invoice as proof of purchase. We accept bKash, Nagad, major credit and debit cards, and cash on delivery for orders under 10000 taka. Payment details are never stored on our servers. Gift cards are valid for 12 months after purchase.",
];

const out = path.resolve("../../demo/acme-handbook.pdf");
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, await makePdf(pages));
console.log(`wrote ${out}`);
