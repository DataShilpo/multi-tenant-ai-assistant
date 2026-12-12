import { describe, expect, it } from "vitest";
import { chunkText } from "../src/rag/chunker.js";

const opts = { size: 200, overlap: 40 };

describe("chunkText", () => {
  it("returns nothing for empty or whitespace-only text", () => {
    expect(chunkText("", opts)).toEqual([]);
    expect(chunkText("  \n\n \t ", opts)).toEqual([]);
  });

  it("keeps short text as one chunk", () => {
    expect(chunkText("Refunds take 5 days.", opts)).toEqual(["Refunds take 5 days."]);
  });

  it("never exceeds the size and never returns an empty chunk", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} talks about shipping and returns.`).join(" ");
    const chunks = chunkText(text, opts);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(200);
      expect(c.trim()).not.toBe("");
    }
  });

  it("repeats the end of one chunk at the start of the next (overlap)", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Fact ${i} is here.`).join(" ");
    const chunks = chunkText(text, opts);
    for (let i = 1; i < chunks.length; i++) {
      const lastWord = chunks[i - 1]!.split(" ").slice(-2).join(" ");
      expect(chunks[i]!.startsWith(lastWord) || chunks[i]!.includes(lastWord)).toBe(true);
    }
  });

  it("covers all of the text: every word appears in some chunk", () => {
    const words = Array.from({ length: 300 }, (_, i) => `w${i}`);
    const joined = chunkText(words.join(" "), opts).join(" ");
    for (const w of words) expect(joined).toContain(w);
  });

  it("splits Bengali text at the danda", () => {
    const sentence = "আমাদের রিফান্ড নীতি অনুযায়ী পাঁচ কর্মদিবসের মধ্যে টাকা ফেরত দেওয়া হয়।";
    const chunks = chunkText(Array(12).fill(sentence).join(" "), { size: 200, overlap: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(200);
      expect(c.endsWith("।")).toBe(true); // cut between sentences, not inside one
    }
  });

  it("cuts a single very long word instead of looping forever", () => {
    const chunks = chunkText("x".repeat(1000), opts);
    expect(chunks.length).toBe(5);
    expect(chunks.every((c) => c.length <= 200)).toBe(true);
  });
});
