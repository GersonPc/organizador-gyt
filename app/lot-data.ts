import { DOCUMENT_SLOTS } from './documents.ts';
import { archiveNameKey } from './archive.ts';
import type { DocumentRole } from './documents.ts';
import type { ManualDestination, Observation } from './lot-analysis.ts';
import { hasCertificadora, stationNeedsPhotos, stationParts } from './organizer.ts';
import type { ParsedBoleta, ParsedStation } from './organizer.ts';

export const MIB = 1024 * 1024;
export const PHOTO_ACCEPT = '.jpg,.jpeg,.png,.heic,.heif';
export const LOT_INPUT_ACCEPT = `${PHOTO_ACCEPT},.pdf,.doc,.docx`;
export const LOT_LIMIT = 4;
export const LOT_LIMIT_MESSAGE = `Ya hay ${LOT_LIMIT} lotes guardados. Elimina uno para crear otro.`;
export const LOT_MAX_BYTES = 150 * MIB;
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
export type LotReceipt = ParsedBoleta & { photoStationOrder?: number[] };
export type Lot = LotSummary & LotReceipt & { files: LotFile[]; photoCounts: Record<number, LotPhotoCount> };
export type AgencyFields = Pick<ParsedBoleta, 'agencyCode' | 'agencyName'>;
export type StationFields = Pick<ParsedStation, 'label' | 'ip' | 'serial' | 'datamatrix'>;
export type LotDataEdit = { kind: 'agency'; fields: AgencyFields } | { kind: 'station'; index: number; fields: StationFields };

export function photoStationIndices(receipt: Pick<LotReceipt, 'stations' | 'photoStationOrder'>) {
  return receipt.photoStationOrder ?? receipt.stations.flatMap((station, index) => stationNeedsPhotos(station) ? [index] : []);
}

export function editLotReceipt(receipt: LotReceipt, edit: LotDataEdit): LotReceipt {
  if (edit.kind === 'agency') {
    const agencyCode = edit.fields.agencyCode.trim();
    const agencyName = edit.fields.agencyName.trim();
    const warnings = receipt.warnings.filter((warning) => !warning.startsWith('Revisa el código y nombre'));
    if (!agencyCode || !agencyName) warnings.push('Revisa el código y nombre de la agencia; falta completar los datos.');
    return { ...receipt, agencyCode, agencyName, warnings };
  }

  const previous = receipt.stations[edit.index];
  const label = edit.fields.label.trim().toUpperCase();
  const station = {
    ...previous, label, ip: edit.fields.ip.trim(), serial: edit.fields.serial.trim(), datamatrix: edit.fields.datamatrix.trim(),
    nameMissing: previous.nameMissing && label === previous.label,
  };
  const stations = receipt.stations.map((item, index) => index === edit.index ? station : item);
  const order = photoStationIndices(receipt);
  // Existing photo observations and manual assignments store positions in this order.
  const photoStationOrder = !order.includes(edit.index) && stationNeedsPhotos(station) ? [...order, edit.index] : order;
  const hasMissingName = stations.some((item) => item.nameMissing);
  const hasPartialIdentifiers = stations.some((item) => hasCertificadora(item) && (!item.serial || !item.datamatrix));
  const warnings = receipt.warnings.filter((warning) => !warning.startsWith('Se repite el nombre')
    && (hasMissingName || !warning.startsWith('No se identificó el nombre de algunas cajas'))
    && (hasPartialIdentifiers || !warning.startsWith('Hay certificadoras con solo número de serie'))
    && (!previous.hostname || label === previous.label || !warning.startsWith(`Se encontraron varios nombres para ${previous.hostname}:`)));
  if (hasPartialIdentifiers && !warnings.some((warning) => warning.startsWith('Hay certificadoras con solo número de serie'))) {
    warnings.push('Hay certificadoras con solo número de serie o código DATAMATRIX. Revisa el dato faltante.');
  }
  const names = new Set<string>();
  for (const item of stations) {
    const key = archiveNameKey(stationParts(item.label).folder);
    if (names.has(key)) warnings.push(`Se repite el nombre «${item.label}». Revisa si corresponde a cajas distintas.`);
    names.add(key);
  }
  return { ...receipt, stations, photoStationOrder, warnings };
}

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
