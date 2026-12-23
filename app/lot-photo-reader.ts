import { hasCablePath, hasDisplay, screenText, SIDE } from './lot-visual';
import { parse as readExif } from 'exifr';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import barcodeWasm from 'zxing-wasm/reader/zxing_reader.wasm?url';
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import englishModel from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import type { Worker } from 'tesseract.js';
import { documentDestination, looksLikeCertifierFront, matchPhotoIdentifiers, normalizeText } from './lot-analysis';
import type { Observation } from './lot-analysis';
import type { ParsedStation } from './organizer';
import { drawLotPhoto } from './lot-photo-display';

prepareZXingModule({ overrides: { locateFile: () => barcodeWasm } });

async function setupOcr() {
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  const langPath = new URL('.', new URL(englishModel, window.location.origin)).href;
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: workerUrl, corePath: coreUrl, langPath, workerBlobURL: false, cacheMethod: 'none',
  });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  return worker;
}

function thumbnail(canvas: HTMLCanvasElement) {
  const image = document.createElement('canvas');
  image.width = image.height = SIDE;
  const ctx = image.getContext('2d')!;
  ctx.drawImage(canvas, 0, 0, SIDE, SIDE);
  return ctx.getImageData(0, 0, SIDE, SIDE).data;
}

export function createPhotoReader(stations: ParsedStation[]) {
  let ocr: Promise<Worker> | undefined;
  return {
    async read(file: File): Promise<Observation> {
      const captured = await Promise.resolve().then(() => readExif(file, ['DateTimeOriginal'])).catch(() => null);
      const capturedAt = captured?.DateTimeOriginal instanceof Date ? captured.DateTimeOriginal.getTime() : undefined;
      const { canvas, context } = await drawLotPhoto(file, 2000);
      let barcodes: Awaited<ReturnType<typeof readBarcodes>> = [];
      let warning: string | undefined;
      try {
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        barcodes = await readBarcodes(pixels, { formats: ['DataMatrix', 'QRCode', 'Code128', 'Code39', 'ITF'], tryHarder: true, tryRotate: true });
      } catch {
        warning = 'No se pudo leer el código impreso.';
      }
      const codes = barcodes.map(({ text, position, format }) => {
        const x = Math.max(...Object.values(position).map((point) => point.x)) - Math.min(...Object.values(position).map((point) => point.x));
        const y = Math.max(...Object.values(position).map((point) => point.y)) - Math.min(...Object.values(position).map((point) => point.y));
        const factor = format === 'DataMatrix' || format === 'QRCode' ? 1 : 0.55;
        return { text, size: Math.max(x / canvas.width, y / canvas.height) * factor };
      });
      const matchedCode = matchPhotoIdentifiers(stations, codes);
      if (matchedCode && (matchedCode.size < 0.075
        || (matchedCode.serialSize !== undefined && matchedCode.inventorySize !== undefined))) {
        return { match: matchedCode, capturedAt };
      }

      try {
        const worker = await (ocr ??= setupOcr());
        const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
        const words = data.blocks?.flatMap((block) => block.paragraphs)
          .flatMap((paragraph) => paragraph.lines).flatMap((line) => line.words) || [];
        const evidence = words.filter((word) => word.confidence >= 25)
          .map(({ text, bbox }) => ({ text, size: 5 * (bbox.y1 - bbox.y0) / canvas.height }));
        const match = matchPhotoIdentifiers(stations, [...codes, ...evidence]);
        if (match) return { match, capturedAt };

        const text = normalizeText(data.text);
        if (/BOLETA\s+(?:DE\s+)?SERVICIO|INFORME\s+(?:DE\s+)?FINALIZACION|MANTENIMIENTO\s+(?:DE\s+)?CERTIFICADORAS/.test(text)) {
          const role = documentDestination(text);
          if (role) return { destination: { kind: role } };
        }
        const looksLikeLabel = barcodes.length > 0 || /\b(?:GTC[A-Z0-9-]*|TECNASA|DATAMATRIX|SERIE)\b/.test(text);
        if (looksLikeLabel) return { capturedAt, warning: 'Etiqueta sin coincidencia clara en la boleta.' };
        if (looksLikeCertifierFront(text)) return { capturedAt, front: true };
        const pixels = thumbnail(canvas);
        if (screenText(text) || hasDisplay(pixels, evidence.length)) return { destination: { kind: 'pantalla' }, capturedAt };
        if (/\b(?:CABLEADO|TOMA\s+DE\s+RED|PUERTO\s+DE\s+RED|RJ[ -]?45|CAT\s*[56][AE]?)\b/.test(text) || hasCablePath(pixels)) {
          return { capturedAt, cable: true };
        }
        return { capturedAt, warning };
      } catch {
        return matchedCode ? { match: matchedCode, capturedAt } : { capturedAt, retry: true, warning: 'No se pudo leer el texto en la foto.' };
      }
    },
    async close() {
      const active = await ocr?.catch(() => undefined);
      await active?.terminate();
    },
  };
}
