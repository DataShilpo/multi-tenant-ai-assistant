export interface ChunkOptions {
  /** Maximum characters per chunk. */
  size: number;
  /** Characters repeated from the end of the previous chunk, so a sentence cut at a boundary is still found. */
  overlap: number;
}

/**
 * Splits text into chunks of at most `size` characters, preferring paragraph, then sentence,
 * then word boundaries. Sentence ends include the Bengali danda (।) as well as . ! ?
 * Never returns an empty chunk, and always terminates (every unit is at most `size` long).
 */
export function chunkText(input: string, opts: ChunkOptions): string[] {
  const size = Math.max(50, opts.size);
  const overlap = Math.min(Math.max(0, opts.overlap), Math.floor(size / 2));
  const text = input
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) return [];
  return pack(splitUnits(text, size), size, overlap);
}

/** Breaks text into pieces that are each at most `size` long. */
function splitUnits(text: string, size: number): string[] {
  const units: string[] = [];
  for (const paragraph of text.split(/\n\s*\n/)) {
    const p = paragraph.replace(/\s*\n\s*/g, " ").trim();
    if (!p) continue;
    if (p.length <= size) {
      units.push(p);
      continue;
    }
    for (const sentence of p.split(/(?<=[.!?।])\s+/u)) {
      const s = sentence.trim();
      if (!s) continue;
      if (s.length <= size) units.push(s);
      else units.push(...splitByWords(s, size));
    }
  }
  return units;
}

function splitByWords(s: string, size: number): string[] {
  const out: string[] = [];
  let current = "";
  for (const word of s.split(" ")) {
    if (word.length > size) {
      // a single "word" longer than a chunk (a URL, or text without spaces): cut it
      if (current) out.push(current);
      current = "";
      for (let i = 0; i < word.length; i += size) out.push(word.slice(i, i + size));
      continue;
    }
    const joined = current ? `${current} ${word}` : word;
    if (joined.length <= size) current = joined;
    else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

function pack(units: string[], size: number, overlap: number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const unit of units) {
    const joined = current ? `${current} ${unit}` : unit;
    if (joined.length <= size) {
      current = joined;
      continue;
    }
    chunks.push(current);
    const tail = overlap > 0 ? tailOf(current, overlap) : "";
    current = tail && tail.length + 1 + unit.length <= size ? `${tail} ${unit}` : unit;
  }
  if (current) chunks.push(current);
  return chunks;
}

/** The last `n` characters of `s`, starting at a word boundary. */
function tailOf(s: string, n: number): string {
  if (s.length <= n) return s;
  const t = s.slice(-n);
  const space = t.search(/\s/);
  return (space > 0 ? t.slice(space + 1) : t).trim();
}
