import type { PDFDocumentProxy } from 'pdfjs-dist';
import { parseReceiptPages } from './receipt-layout.ts';
import type { ReceiptCell } from './receipt-layout.ts';
import { pdfPageText } from './pdf-text.ts';
import { receiptDateFromMetadata, receiptDateFromText } from './receipt-date.ts';

async function withPdf<T>(file: File, read: (document: PDFDocumentProxy) => Promise<T>) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    return await read(await task.promise);
  } finally {
    await task.destroy();
  }
}

async function readPdfCells(document: PDFDocumentProxy, pageLimit = Infinity) {
  const pages: ReceiptCell[][] = [];
  for (let number = 1; number <= Math.min(document.numPages, pageLimit); number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    pages.push(content.items.filter((item): item is ReceiptCell & typeof item => 'str' in item));
  }
  return pages;
}

async function readMetadataDate(document: PDFDocumentProxy) {
  const data = await document.getMetadata().catch(() => undefined);
  const info = data?.info as { CreationDate?: string; ModDate?: string } | undefined;
  return receiptDateFromMetadata(info?.CreationDate, data?.metadata?.get('xmp:createdate'),
    info?.ModDate, data?.metadata?.get('xmp:modifydate'));
}

export async function readPdfText(file: File, pageLimit?: number) {
  const pages = await withPdf(file, (document) => readPdfCells(document, pageLimit));
  return pages.map((page) => page.map(({ str, hasEOL }) => `${str}${hasEOL ? '\n' : ' '}`).join('')).join('\n');
}

export async function readReceipt(file: File) {
  return withPdf(file, async (document) => {
    const receipt = parseReceiptPages(await readPdfCells(document), file.name);
    return { ...receipt, receiptDate: receipt.receiptDate ?? await readMetadataDate(document) };
  });
}

export async function readReceiptDate(file: File) {
  return withPdf(file, async (document) => {
    const pages = await readPdfCells(document);
    return receiptDateFromText(pages.map(pdfPageText).join('\n')) ?? await readMetadataDate(document);
  });
}
