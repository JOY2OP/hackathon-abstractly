import { readFile } from "node:fs/promises";
import { PDFParse } from "pdf-parse";

export interface ParsedPdf {
  buffer: Buffer;
  pages: string[];
}

export async function parsePdf(filePath: string): Promise<ParsedPdf> {
  const buffer = await readFile(filePath);
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const result = await parser.getText();
    return {
      buffer,
      pages: result.pages.map((page) => page.text),
    };
  } finally {
    await parser.destroy();
  }
}

export function normalizeEvidence(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

