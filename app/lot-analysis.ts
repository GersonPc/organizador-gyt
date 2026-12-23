import type { DocumentRole } from './documents.ts';
import { DOCUMENT_SLOTS } from './documents.ts';
import { isLotDocument, lotImageType, photoStationIndices } from './lot-data.ts';
import type { Lot, LotFile, LotPhotoCount, LotReceipt, LotStatus } from './lot-data.ts';
import { photoRoleLabel, requiredPhotoRoles, stationParts } from './organizer.ts';
import type { ParsedStation, RequiredPhotoRole } from './organizer.ts';

export type LotPhotoRole = RequiredPhotoRole;
export type Destination =
  | { kind: 'photo'; station: number; role: LotPhotoRole }
  | { kind: DocumentRole | 'cableado' | 'pantalla' | 'omit' };
export type ManualDestination = Destination | { kind: 'frontalMultiple'; stations: number[]; order?: number };
const REVIEW_UNIDENTIFIED_PHOTOS_SINCE = 4;
export const PHOTO_ANALYSIS_VERSION = 5;
export type Observation = {
  version?: 2 | 3 | 4 | typeof PHOTO_ANALYSIS_VERSION;
  destination?: Destination;
  match?: { station: number; size: number; serialSize?: number; inventorySize?: number };
  front?: boolean;
  cable?: boolean;
  capturedAt?: number;
  warning?: string;
  retry?: true;
};
export type Assignment = { file: LotFile; note?: string; reused?: true };
const DETAIL_SIZE = 0.085;
const LOCATION_SIZE = 0.048;
const REUSED_FRONT_NOTE = 'Vista frontal reutilizada';

export function normalizeText(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
}
const compact = (text: string) => normalizeText(text).replace(/[^A-Z0-9]/g, '');
export function isLotPhoto(name: string) {
  return Boolean(lotImageType(name));
}

export function isRetryableAnalysis(info?: Observation) {
  return info?.retry === true || info?.warning === 'No se pudo analizar el archivo.'
    || info?.warning === 'No se pudo leer el texto en la foto.';
}

export function lotFileNeedsAnalysis(file: LotFile) {
  const info = file.observation;
  if (!info || isRetryableAnalysis(info)) return true;
  if (!isLotPhoto(file.name)) return false;
  return info.version === undefined || ((info.version === 2 || info.version === 4) && !file.assignment && !info.destination && !info.match && !info.front && !info.cable && !info.warning);
}

export function canSaveLotAnalysis(previous: Observation | undefined, next: Observation) {
  if (!previous) return true;
  const versionChange = (next.version ?? 0) - (previous.version ?? 0);
  if (isRetryableAnalysis(previous)) return versionChange > 0 || (versionChange === 0 && !isRetryableAnalysis(next));
  return versionChange > 0 && !isRetryableAnalysis(next);
}

export function looksLikeCertifierFront(text: string) {
  return /\b(?:[O0]LIVE[T7]{1,2}[I1L]?|PR\s*2(?:\s*PLUS)?)\b/.test(text)
    || (/\b[O0]LIVE[TK7]{2}[I1L]\b/.test(text) && /\b(?:EJECT|BREAK|STATION\s*[12])\b/.test(text));
}

export function documentDestination(text: string): DocumentRole | undefined {
  const words = normalizeText(text).replace(/\s+/g, ' ');
  const title = words.slice(0, 200);
  if (/\bBOLETA\s+(?:DE\s+)?SERVICIO\b/.test(title)) return 'boleta';
  if (/\bINFORME\s+(?:DE\s+)?FINALIZACION\b/.test(title)
    || (/\bMANTENIMIENTO\s+(?:DE\s+)?CERTIFICADORAS\b/.test(title) && /\b(?:OBJETIVO|ALCANCES)\b/.test(words))) return 'informe';
  if (/\bBOLETA\b/.test(words) && !/\bINFORME\b/.test(words)) return 'boleta';
  if (/\bINFORME\b/.test(words) && !/\bBOLETA\b/.test(words)) return 'informe';
}

function namedPhotoRole(name: string): LotPhotoRole | undefined {
  const inventory = /\bINVENTARIO\b/.test(name) || /\bDATAMATRIX\s+2$/.test(name);
  return inventory ? (/\bUBICACION\b/.test(name) ? 'ubicacionInventario' : 'inventario')
    : /\bUBICACION\b/.test(name) ? 'ubicacion'
    : /\b(?:SERIE|DATAMATRIX)\b/.test(name) ? 'serie'
    : /\b(?:CERTIFICADORA|FRONTAL|FRENTE)\b/.test(name) ? 'certificadora' : undefined;
}

export function namedDestination(file: LotFile, stations: ParsedStation[]): Destination | undefined {
  const name = normalizeText(file.name.replace(/\.[^.]+$/, ''));
  const sourcePath = normalizeText(file.sourcePath || '');
  if (file.kind === 'cableado' || isLotDocument(file.kind)) return { kind: file.kind };
  if (/\.docx?$/i.test(file.name)) return { kind: 'word' };
  if (!isLotPhoto(file.name)) {
    const role = documentDestination(name);
    if (role) return { kind: role };
    return;
  }
  if (/^(?:SCREEN[ _-]?SHOT|SCREEN[ _-]?CAPTURE|CAPTURA[ _-]+DE[ _-]+PANTALLA|FOTO[ _-]+DE[ _-]+MONITOR)(?:[^A-Z]|$)/.test(name)) return { kind: 'pantalla' };
  if (/\bCABLEADO\b/.test(`${name} ${sourcePath}`)) return { kind: 'cableado' };
  const role = namedPhotoRole(name);
  if (role) {
    const filenameIp = name.match(/(?:^|[_ -])IP[_ -]+((?:\d{1,3}\.){3}\d{1,3})/i)?.[1]
      || name.match(/(?:^|[^\d])((?:\d{1,3}\.){3}\d{1,3})(?!\d)/)?.[1];
    const filenameStation = name.match(/^(.+?)[_ -]+IP(?=[_ -])/)?.[1]
      || name.match(/(?:^|[ _-])(CAJA\s*\d+|CAJA\s*AUTOBANCO)(?=$|[ _-])/)?.[1]
      || name.match(/^(.+?)[_ -]+FOTOGRAFIA\b/)?.[1];
    const folders = sourcePath.split('/').map(compact);
    const candidates = stations.flatMap((station, index) => {
      const { folder, prefix } = stationParts(station.label);
      const keys = [compact(folder), compact(prefix)];
      const matchesLabel = (filenameStation && keys.includes(compact(filenameStation))) || keys.some((key) => folders.includes(key));
      const matchesIp = filenameIp && filenameIp === station.ip;
      const matchesByIp = matchesIp && !filenameStation && !folders.some((folder) => folder.startsWith('CAJA'));
      return (matchesLabel && (!filenameIp || matchesIp)) || matchesByIp ? [index] : [];
    });
    if (candidates.length === 1) return { kind: 'photo', station: candidates[0], role };
  }
}

export function matchPhotoIdentifiers(stations: ParsedStation[], evidence: { text: string; size: number }[]): Observation['match'] {
  const sizes = new Map<string, number>();
  for (const { text, size } of evidence) {
    for (const token of normalizeText(text).match(/[A-Z0-9]+(?:-[A-Z0-9]+)*/g) || []) {
      const code = compact(token);
      if (code.length >= 5) sizes.set(code, Math.max(size, sizes.get(code) || 0));
    }
  }
  const matches = stations.flatMap(({ serial, datamatrix }, station) => {
    const serialSize = sizes.get(compact(serial));
    const inventorySize = sizes.get(compact(datamatrix));
    return serialSize !== undefined || inventorySize !== undefined
      ? [{ station, size: Math.max(serialSize ?? 0, inventorySize ?? 0), serialSize, inventorySize }] : [];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function organizeLot(
  stations: ParsedStation[],
  files: LotFile[],
  observations: Record<string, Observation>,
  overrides: Record<string, ManualDestination>,
  photoCounts: Record<number, LotPhotoCount> = {},
) {
  const boxes = stations.map((): Partial<Record<LotPhotoRole, Assignment>> => ({}));
  const documents: Partial<Record<DocumentRole, Assignment>> = {};
  const screens: Assignment[] = [];
  const cable: Assignment[] = [];
  const used = new Set<string>();
  const warnings: string[] = [];
  const classified = new Map(files.map((file) => [file.id, overrides[file.id] || observations[file.id]?.destination || namedDestination(file, stations)]));
  const matches = files.filter(({ id }) => !classified.get(id) && observations[id]?.match);
  const identifierEvidence = files.flatMap(({ id }) => {
    const match = observations[id]?.match;
    const target = classified.get(id);
    return match && (!target || (target.kind === 'photo' && target.station === match.station && target.role !== 'certificadora')) ? [match] : [];
  });
  const roles = stations.map((_, index) => {
    const manualCount = photoCounts[index];
    if (manualCount) return requiredPhotoRoles(manualCount === 5);
    const hasInventoryRole = [...classified.values()].some((value) => value?.kind === 'photo' && value.station === index
      && (value.role === 'inventario' || value.role === 'ubicacionInventario'));
    const clearlySeparate = identifierEvidence.some((match) => {
      return match.station === index && (match.serialSize ?? 0) >= DETAIL_SIZE && match.inventorySize === undefined;
    }) && identifierEvidence.some((match) => {
      return match.station === index && (match.inventorySize ?? 0) >= DETAIL_SIZE && match.serialSize === undefined;
    }) && !identifierEvidence.some((match) => {
      return match.station === index && match.size >= DETAIL_SIZE && match.serialSize !== undefined && match.inventorySize !== undefined;
    });
    return requiredPhotoRoles(hasInventoryRole || clearlySeparate);
  });

  function assign(file: LotFile, destination: Destination, note?: string, reused?: true) {
    const { kind } = destination;
    if (kind === 'photo') {
      const box = boxes[destination.station];
      if (!box || !roles[destination.station].includes(destination.role)) return false;
      const current = box[destination.role];
      if (current && (!current.reused || reused)) return false;
      box[destination.role] = { file, note, reused };
    } else if (kind === 'cableado') {
      cable.push({ file, note });
    } else if (kind === 'pantalla') {
      screens.push({ file });
    } else if (kind !== 'omit') {
      if (documents[kind]) return false;
      documents[kind] = { file, note };
    }
    used.add(file.id);
    return true;
  }

  // Dedicated manual assignments take priority over copies in other boxes.
  for (const file of files) {
    const override = overrides[file.id];
    if (override && override.kind !== 'frontalMultiple') assign(file, override);
  }
  const extraFronts: { file: LotFile; station: number; order: number }[] = [];
  for (const file of files) {
    const override = overrides[file.id];
    if (override?.kind !== 'frontalMultiple') continue;
    const first = override.stations.findIndex((station) => assign(file, { kind: 'photo', station, role: 'certificadora' }));
    if (first >= 0) for (const station of override.stations.slice(first + 1)) extraFronts.push({ file, station, order: override.order ?? 0 });
  }
  for (const { file, station } of extraFronts.sort((a, b) => b.order - a.order)) {
    assign(file, { kind: 'photo', station, role: 'certificadora' }, REUSED_FRONT_NOTE, true);
  }
  for (const file of files) {
    const saved = observations[file.id]?.destination;
    if (saved?.kind === 'photo' && !overrides[file.id]) assign(file, saved);
  }
  for (const file of files) {
    if (overrides[file.id] || observations[file.id]?.destination?.kind === 'photo') continue;
    const explicit = classified.get(file.id);
    if (explicit && explicit.kind !== 'frontalMultiple') assign(file, explicit);
  }

  const remaining = () => files.filter((file) => !used.has(file.id) && !overrides[file.id]);
  function assignLabels(index: number, candidates: LotFile[], detail: LotPhotoRole, location: LotPhotoRole) {
    candidates.sort((a, b) => observations[b.id].match!.size - observations[a.id].match!.size);
    const [largest, smallest] = [candidates[0], candidates.at(-1)];
    if (largest && smallest && largest !== smallest
      && observations[largest.id].match!.size > 1.5 * observations[smallest.id].match!.size) {
      assign(largest, { kind: 'photo', station: index, role: detail });
      assign(smallest, { kind: 'photo', station: index, role: location });
    }
    for (const candidate of candidates.filter(({ id }) => !used.has(id))) {
      const size = observations[candidate.id].match!.size;
      if (size >= DETAIL_SIZE) assign(candidate, { kind: 'photo', station: index, role: detail });
      else if (size > 0 && size <= LOCATION_SIZE) assign(candidate, { kind: 'photo', station: index, role: location });
    }
  }
  for (const [index, boxRoles] of roles.entries()) {
    const candidates = matches.filter(({ id }) => !used.has(id) && observations[id].match!.station === index);
    if (boxRoles.includes('inventario')) {
      const onlySerial = candidates.filter(({ id }) => observations[id].match!.serialSize !== undefined && observations[id].match!.inventorySize === undefined);
      const onlyInventory = candidates.filter(({ id }) => observations[id].match!.inventorySize !== undefined && observations[id].match!.serialSize === undefined);
      assignLabels(index, onlySerial, 'serie', 'ubicacion');
      assignLabels(index, onlyInventory, 'inventario', 'ubicacionInventario');
    } else {
      assignLabels(index, candidates, 'serie', 'ubicacion');
    }
  }

  // A front with no sticker can be associated when its capture time is clearly
  // closer to a single station than to the other stations with known labels.
  const timedFronts = remaining().flatMap((file) => {
    const info = observations[file.id];
    if (!info?.front || !info.capturedAt || info.warning || classified.get(file.id)) return [];
    const distances = boxes.flatMap((box, index) => {
      const times = [box.serie, box.ubicacion, box.inventario, box.ubicacionInventario].flatMap((entry) => {
        const time = entry && observations[entry.file.id]?.capturedAt;
        return time ? [Math.abs(time - info.capturedAt!)] : [];
      });
      return times.length ? [{ index, distance: Math.min(...times) }] : [];
    }).sort((a, b) => a.distance - b.distance);
    const [closest, next] = distances;
    return closest && closest.distance <= 35 * 60_000 && (!next || next.distance - closest.distance >= 2 * 60_000)
      ? [{ file, ...closest }] : [];
  });
  for (const { file, index } of timedFronts.sort((a, b) => a.distance - b.distance)) {
    assign(file, { kind: 'photo', station: index, role: 'certificadora' }, 'Asociada por hora de captura');
  }

  const unattachedFronts = remaining().filter(({ id }) => observations[id]?.front && !classified.get(id));
  const frontsNeedReview = unattachedFronts.some(({ id }) => observations[id].warning
    || (observations[id].version ?? 0) >= REVIEW_UNIDENTIFIED_PHOTOS_SINCE);
  const openFronts = boxes.flatMap((box, index) => box.certificadora ? [] : [index]);
  if (!frontsNeedReview && unattachedFronts.length === 1 && openFronts.length === 1) {
    assign(unattachedFronts[0], { kind: 'photo', station: openFronts[0], role: 'certificadora' }, 'Única vista frontal disponible');
  } else if (!frontsNeedReview && unattachedFronts.length < openFronts.length) {
    const sample = unattachedFronts.length === 1 ? unattachedFronts[0]
      : boxes.find(({ certificadora }) => certificadora && !overrides[certificadora.file.id])?.certificadora?.file;
    // General fronts can be reused when they are short. Never copy a serial or location photo.
    if (sample && unattachedFronts.every(({ id }) => id === sample.id)) {
      for (const station of openFronts) {
        assign(sample, { kind: 'photo', station, role: 'certificadora' }, REUSED_FRONT_NOTE, true);
      }
    }
  }

  for (const file of remaining()) {
    const info = observations[file.id];
    if (!isLotPhoto(file.name) || classified.get(file.id) || !info || info.front || info.match) continue;
    if (info.cable) assign(file, { kind: 'cableado' }, 'Detectada por el contenido de la foto');
    // Keep the wiring assignments already shown in lots analyzed under the previous rule.
    else if ((info.version ?? 0) < REVIEW_UNIDENTIFIED_PHOTOS_SINCE && !info.warning
      && !namedPhotoRole(normalizeText(file.name.replace(/\.[^.]+$/, '')))) {
      assign(file, { kind: 'cableado' }, 'Clasificada por descarte');
    }
  }

  for (const [index, box] of boxes.entries()) {
    const missing = roles[index].filter((role) => !box[role]);
    if (missing.length) warnings.push(`${stations[index].label}. Falta ${missing.map((role) => role === 'certificadora' ? 'vista frontal' : photoRoleLabel(role, roles[index].length === 5).toLowerCase()).join(', ')}.`);
  }
  const reused = boxes.flatMap((box, index) => box.certificadora?.reused ? [stations[index].label] : []);
  if (reused.length) warnings.push(`${REUSED_FRONT_NOTE} en ${reused.join(', ')}.`);
  const pending = files.filter(({ id }) => !used.has(id));
  if (pending.length) warnings.push(`${pending.length} archivo${pending.length === 1 ? ' pendiente de asignar' : 's pendientes de asignar'}.`);
  return { boxes, roles, screens, cable, documents, warnings, pending };
}

export function lotDestinationIsAvailable(plan: ReturnType<typeof organizeLot>, target: Destination, fileId: string) {
  if (target.kind === 'pantalla' || target.kind === 'omit' || target.kind === 'cableado') return true;
  if (target.kind === 'photo') {
    if (!plan.roles[target.station]?.includes(target.role)) return false;
    const entry = plan.boxes[target.station][target.role];
    return !entry || entry.file.id === fileId || entry.reused === true;
  }
  const entry = plan.documents[target.kind];
  return !entry || entry.file.id === fileId;
}

export function organizeSavedLot(lot?: Pick<Lot, 'stations' | 'photoStationOrder' | 'files' | 'photoCounts' | 'warnings'>) {
  const files = lot?.files ?? [];
  const stationIndices = lot ? photoStationIndices(lot) : [];
  const stations = lot ? stationIndices.map((index) => lot.stations[index]) : [];
  const facts = Object.fromEntries(files.flatMap((file) => file.observation ? [[file.id, file.observation]] : [])) as Record<string, Observation>;
  const overrides = Object.fromEntries(files.flatMap((file) => file.assignment ? [[file.id, file.assignment]] : [])) as Record<string, ManualDestination>;
  const plan = organizeLot(stations, files, facts, overrides, lot?.photoCounts);
  const warnings = [
    ...(lot?.warnings ?? []),
    ...plan.warnings,
    ...(!plan.cable.length ? ['No hay fotos asignadas a Estado de cableado.'] : []),
    ...DOCUMENT_SLOTS.filter(({ role }) => !plan.documents[role]).map(({ label }) => `Falta ${label.toLowerCase()}.`),
  ];
  const downloadable = plan.cable.length > 0 || Object.keys(plan.documents).length > 0
    || plan.boxes.some((box) => Object.keys(box).length > 0);
  const status: LotStatus = !downloadable ? 'not-ready' : warnings.length ? 'review' : 'ready';
  return { stations, stationIndices, facts, overrides, plan, warnings, status };
}

export function preservePhotoAssignments(lot: Pick<Lot, 'files' | 'photoCounts'> & LotReceipt, updated: LotReceipt) {
  const before = organizeSavedLot(lot);
  const after = organizeSavedLot({ ...lot, ...updated });
  const findings = new Map<string, Observation>();
  function preserve(file: LotFile, destination: Destination) {
    if (!file.assignment && !file.observation?.destination) {
      findings.set(file.id, { ...file.observation, destination, version: PHOTO_ANALYSIS_VERSION });
    }
  }
  for (const file of lot.files) {
    if (file.assignment || file.observation?.destination) continue;
    const previous = namedDestination(file, before.stations);
    if (previous?.kind !== 'photo') continue;
    const next = namedDestination(file, after.stations);
    if (next?.kind !== 'photo' || next.station !== previous.station || next.role !== previous.role) preserve(file, previous);
  }
  for (const [station, box] of before.plan.boxes.entries()) {
    for (const role of before.plan.roles[station]) {
      const previous = box[role];
      if (previous && !previous.reused && previous.file.id !== after.plan.boxes[station]?.[role]?.file.id) {
        preserve(previous.file, { kind: 'photo', station, role });
      }
    }
  }
  return findings;
}
