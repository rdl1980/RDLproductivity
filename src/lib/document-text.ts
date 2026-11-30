/**
 * Extracts the paragraphs of a document so two versions can be compared.
 * Works in the browser and on the server (no DOM): Word files are unzipped
 * with `DecompressionStream` and their XML is scanned with a small tokenizer.
 */

export const COMPARABLE_EXTENSIONS = [".docx", ".txt", ".md", ".markdown"] as const;

export class DocumentReadError extends Error {}

export function isComparableName(name: string): boolean {
  const lower = name.toLowerCase();
  return COMPARABLE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export async function extractParagraphs(name: string, bytes: Uint8Array): Promise<string[]> {
  const isZip = bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (/\.doc$/i.test(name)) {
    throw new DocumentReadError("Il vecchio formato .doc non è supportato: salvalo come .docx.");
  }
  if (/\.docx$/i.test(name) || isZip) {
    if (!isZip) throw new DocumentReadError("Il file non sembra un documento Word .docx valido.");
    return paragraphsFromDocumentXml(await readZipEntry(bytes, "word/document.xml"));
  }
  return decodeText(bytes).split(/\r\n|\r|\n/);
}

export function decodeText(bytes: Uint8Array): string {
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(bytes);
  return text.replace(/^﻿/, "");
}

/** Minimal ZIP reader: finds one entry through the central directory. */
async function readZipEntry(bytes: Uint8Array, entryName: string): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new DocumentReadError("Il file non sembra un documento Word .docx valido.");

  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const names = new TextDecoder();
  for (let n = 0; n < count && offset + 46 <= bytes.length; n++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeader = view.getUint32(offset + 42, true);
    const name = names.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (name === entryName) {
      const start =
        localHeader +
        30 +
        view.getUint16(localHeader + 26, true) +
        view.getUint16(localHeader + 28, true);
      const data = bytes.subarray(start, start + compressedSize);
      if (method === 0) return new TextDecoder("utf-8").decode(data);
      if (method === 8) return new TextDecoder("utf-8").decode(await inflate(data));
      throw new DocumentReadError("Compressione del .docx non supportata.");
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new DocumentReadError("Nel file non c’è il testo di un documento Word.");
}

/** Decompressed size cap: far above any manuscript, far below a zip bomb. */
const MAX_XML_BYTES = 64 * 1024 * 1024;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const reader = new Response(data as BodyInit)
    .body!.pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_XML_BYTES) {
      await reader.cancel();
      throw new DocumentReadError("Il documento è troppo grande.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const TAG_RE = /<(\/?)([\w.-]+:)?([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const value =
        code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : +code.slice(1);
      return Number.isFinite(value) ? String.fromCodePoint(value) : match;
    }
    return ENTITIES[code] ?? match;
  });
}

/**
 * Paragraph texts of `word/document.xml`, in document order (table cells and
 * text boxes included). Deleted tracked changes and field codes are skipped.
 */
export function paragraphsFromDocumentXml(xml: string): string[] {
  const prefixMatch = new RegExp(`xmlns:([\\w.-]+)="${W_NS}"`).exec(xml);
  const w = `${prefixMatch?.[1] ?? "w"}:`;
  // Text boxes appear twice (modern markup and VML fallback): keep the first.
  const source = xml.replace(/<mc:Fallback\b[\s\S]*?<\/mc:Fallback>/g, "");

  const out: string[] = [];
  const open: number[] = []; // indexes in `out` of the paragraphs being read
  let skipDepth = 0; // inside pPr/rPr (tab stops are not tabs)
  let inText = false;

  for (const match of source.matchAll(TAG_RE)) {
    const [, closing, prefix, local, , selfClosing, text] = match;
    if (text !== undefined) {
      if (inText && skipDepth === 0 && open.length) {
        out[open[open.length - 1]] += decodeEntities(text);
      }
      continue;
    }
    if (prefix !== w) continue;
    if (local === "pPr" || local === "rPr") {
      if (!selfClosing) skipDepth += closing ? -1 : 1;
      continue;
    }
    if (local === "p") {
      if (closing) open.pop();
      else {
        out.push("");
        if (!selfClosing) open.push(out.length - 1);
      }
      continue;
    }
    if (local === "t") {
      inText = !closing && !selfClosing;
      continue;
    }
    if (closing || skipDepth > 0 || !open.length) continue;
    const at = open[open.length - 1];
    if (local === "tab") out[at] += "\t";
    else if (local === "br" || local === "cr") out[at] += "\n";
    else if (local === "noBreakHyphen") out[at] += "-";
  }
  return out;
}
