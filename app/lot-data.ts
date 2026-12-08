import { DOCUMENT_SLOTS } from './documents.ts';
import type { DocumentRole } from './documents.ts';
import type { ManualDestination, Observation } from './lot-analysis.ts';
import type { ParsedBoleta } from './organizer.ts';

export const MIB = 1024 * 1024;
export const PHOTO_ACCEPT = '.jpg,.jpeg,.png,.heic,.heif';
export const LOT_INPUT_ACCEPT = `${PHOTO_ACCEPT},.pdf,.doc,.docx`;
export const LOT_LIMIT = 3;
export const LOT_MAX_BYTES = 120 * MIB;
export const LOT_PHOTO_MAX = 4 * MIB;
export const LOT_DOCUMENT_MAX = 10 * MIB;
export const LOT_API = '/api/lotes';
export const LOT_FILE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export type LotFileKind = 'entrada' | 'fotos' | 'cableado' | DocumentRole;
export type LotPhotoCount = 3 | 5;

export type LotFile = {
  id: string;
  kind: LotFileKind;
  name: string;
  size: number;
  revision: string;
  uploadedAt: string;
  sourcePath?: string;
  observation?: Observation;
  assignment?: ManualDestination;
};

export type LotStatus = 'not-ready' | 'review' | 'ready';

export type LotSummary = Pick<ParsedBoleta, 'receiptDate'> & {
  id: string;
  agencyCode: string;
  agencyName: string;
  referenceName: string;
  bytes: number;
  fileCount: number;
  changedAt: number;
  revision: number;
  status: LotStatus;
};
export type Lot = LotSummary & ParsedBoleta & { files: LotFile[]; photoCounts: Record<number, LotPhotoCount> };

const imageTypes: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic', '.heif': 'image/heif',
};

export function lotImageType(name: string) {
  return imageTypes[fileExtension(name)];
}

export function isLotDocument(kind: string): kind is DocumentRole {
  return DOCUMENT_SLOTS.some((slot) => slot.role === kind);
}

export function lotFileFormatError(kind: LotFileKind, name: string) {
  const accepted = kind === 'entrada' ? LOT_INPUT_ACCEPT : DOCUMENT_SLOTS.find((slot) => slot.role === kind)?.accept ?? PHOTO_ACCEPT;
  const extension = fileExtension(name);
  if (!name || name.length > 240 || /[/\\\u0000-\u001f\u007f]/.test(name) || !accepted.split(',').includes(extension)) {
    return 'El nombre o formato del archivo no es válido para este apartado.';
  }
  return null;
}

function fileExtension(name: string) {
  return name.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase() || '';
}

export function lotFileError(kind: LotFileKind, name: string, size: number) {
  const formatError = lotFileFormatError(kind, name);
  if (formatError) return formatError;
  const photo = PHOTO_ACCEPT.split(',').includes(fileExtension(name));
  const limit = photo ? LOT_PHOTO_MAX : LOT_DOCUMENT_MAX;
  if (!Number.isSafeInteger(size) || size < 1) return 'El archivo está vacío.';
  if (size > limit) return `${photo ? 'Cada imagen' : 'Cada documento'} puede pesar hasta ${limit / MIB} MB.`;
  return null;
}

export function sourceFolder(path: string) {
  return path.split(/[/\\]/).filter((part) => part && part !== '.' && part !== '..')
    .slice(-2).join('/').replace(/[\u0000-\u001f\u007f]/g, '').slice(-400);
}
