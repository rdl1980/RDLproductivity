import { describe, expect, it } from "vitest";

import {
  decodeText,
  DocumentReadError,
  extractParagraphs,
  isComparableName,
  paragraphsFromDocumentXml,
} from "./document-text";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const MC = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';

const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W} ${MC}><w:body>
<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Capitolo 1</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">La pioggia </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>cadeva &amp; basta</w:t></w:r><w:r><w:tab/><w:t>fine</w:t><w:br/><w:t>a capo</w:t></w:r></w:p>
<w:p><w:del><w:r><w:delText>tolto</w:delText></w:r></w:del><w:ins><w:r><w:t>messo</w:t></w:r></w:ins></w:p>
<w:p/>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cella</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent><w:p><w:r><w:t>Casella</w:t></w:r></w:p></w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent><w:p><w:r><w:t>Casella</w:t></w:r></w:p></w:txbxContent></mc:Fallback></mc:AlternateContent></w:r><w:r><w:t>Dopo</w:t></w:r></w:p>
</w:body></w:document>`;

/** Builds a .docx-like zip with one entry, stored or deflated. */
async function zip(name: string, content: string, deflate: boolean): Promise<Uint8Array> {
  const raw = new TextEncoder().encode(content);
  const data = deflate
    ? new Uint8Array(
        await new Response(
          new Response(raw).body!.pipeThrough(new CompressionStream("deflate-raw")),
        ).arrayBuffer(),
      )
    : raw;
  const nameBytes = new TextEncoder().encode(name);
  const local = new Uint8Array(30 + nameBytes.length + data.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(8, deflate ? 8 : 0, true);
  lv.setUint32(18, data.length, true);
  lv.setUint32(22, raw.length, true);
  lv.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(data, 30 + nameBytes.length);

  const central = new Uint8Array(46 + nameBytes.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(10, deflate ? 8 : 0, true);
  cv.setUint32(20, data.length, true);
  cv.setUint32(24, raw.length, true);
  cv.setUint16(28, nameBytes.length, true);
  cv.setUint32(42, 0, true);
  central.set(nameBytes, 46);

  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length, true);

  const out = new Uint8Array(local.length + central.length + end.length);
  out.set(local, 0);
  out.set(central, local.length);
  out.set(end, local.length + central.length);
  return out;
}

const expected = [
  "Capitolo 1",
  "La pioggia cadeva & basta\tfine\na capo",
  "messo",
  "",
  "Cella",
  "Dopo",
  "Casella",
];

describe("document text", () => {
  it("reads paragraphs, tabs, breaks, tables and text boxes from document.xml", () => {
    expect(paragraphsFromDocumentXml(documentXml)).toEqual(expected);
  });

  it("unzips stored and deflated .docx files", async () => {
    for (const deflate of [false, true]) {
      const bytes = await zip("word/document.xml", documentXml, deflate);
      expect(await extractParagraphs("libro.docx", bytes)).toEqual(expected);
    }
  });

  it("rejects files that are not Word documents", async () => {
    await expect(
      extractParagraphs("libro.docx", new TextEncoder().encode("ciao")),
    ).rejects.toBeInstanceOf(DocumentReadError);
    const other = await zip("altro.xml", "<x/>", false);
    await expect(extractParagraphs("libro.docx", other)).rejects.toThrow("Word");
    await expect(extractParagraphs("vecchio.doc", new Uint8Array([1]))).rejects.toThrow(".doc");
  });

  it("reads text files as lines, falling back to Windows-1252", async () => {
    const utf8 = new TextEncoder().encode("﻿prima\r\nseconda è\nterza");
    expect(await extractParagraphs("note.txt", utf8)).toEqual(["prima", "seconda è", "terza"]);
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe8]))).toBe("cafè");
  });

  it("recognises comparable file names", () => {
    expect(isComparableName("Romanzo v2.DOCX")).toBe(true);
    expect(isComparableName("appunti.md")).toBe(true);
    expect(isComparableName("copertina.png")).toBe(false);
  });
});
