import { LOT_API, lotFileError, lotImageType } from './lot-data.ts';
import type { Lot, LotDataEdit, LotFile, LotPhotoCount, LotSummary } from './lot-data.ts';
import type { ManualDestination, Observation } from './lot-analysis.ts';
import type { ParsedBoleta } from './organizer.ts';
import type { ReceiptDate } from './receipt-date.ts';

export class LotRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call(path = '', options: RequestInit = {}) {
  const response = await fetch(LOT_API + path, { ...options, cache: 'no-store' });
  if (!response.ok) {
    const message = await response.json<{ message?: string }>().catch(() => null);
    throw new LotRequestError(message?.message || 'El servicio de lotes no está disponible.', response.status);
  }
  return response;
}

const data = (method: string, value: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
});
const fileRoute = (id: string, fileId: string) => `/${id}/archivos/${fileId}`;

export async function signInLot(password: string) {
  await call('/sesion', data('POST', { password }));
}

export async function signOutLot() {
  await call('/sesion', { method: 'DELETE' });
}

export async function getLots(): Promise<LotSummary[]> {
  return (await call()).json();
}

export async function createLot(receipt: ParsedBoleta, referenceName: string): Promise<{ id: string }> {
  return (await call('', data('POST', { receipt, referenceName }))).json();
}

export async function loadLot(id: string): Promise<Lot> {
  return (await call('/' + id)).json();
}

export async function storeLotData(id: string, edit: LotDataEdit, revision: number): Promise<Lot> {
  const options = data('PATCH', edit);
  return (await call('/' + id, { ...options, headers: { ...options.headers, 'If-Match': String(revision) } })).json();
}

export async function removeLot(id: string, revision?: number) {
  await call('/' + id, { method: 'DELETE', headers: revision === undefined ? undefined : { 'If-Match': String(revision) } });
}

export async function removeLotFile(id: string, file: LotFile) {
  await call(fileRoute(id, file.id), { method: 'DELETE' });
}

export async function uploadLotFile(id: string, file: File, sourcePath: string) {
  const validation = lotFileError('entrada', file.name, file.size);
  if (validation) throw new Error(validation);
  const path = fileRoute(id, crypto.randomUUID());
  const fingerprint = lotImageType(file.name) ? await sha256File(file) : undefined;
  const reservation = await call(path, data('POST', { name: file.name, size: file.size, sourcePath, fingerprint }));
  if (reservation.status === 200) return false;
  try {
    const result = await call(path, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    return result.status === 201;
  } catch (error) {
    // The server also expires abandoned reservations if the connection closes.
    await call(path, { method: 'DELETE', headers: { 'X-Cancelar-Carga': '1' } }).catch(() => undefined);
    throw error;
  }
}

async function sha256File(file: File) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function getLotFile(id: string, file: LotFile) {
  const response = await call(fileRoute(id, file.id), { headers: { 'If-Match': file.revision } });
  const blob = await response.blob();
  if (blob.size !== file.size) throw new Error('El archivo se recibió incompleto. Vuelve a intentarlo.');
  return new File([blob], file.name, { type: lotImageType(file.name) || blob.type });
}

export async function storeLotAnalysis(id: string, findings: Record<string, Observation>) {
  const entries = Object.entries(findings);
  for (let index = 0; index < entries.length; index += 40) {
    await call(`/${id}/analisis`, data('PATCH', Object.fromEntries(entries.slice(index, index + 40))));
  }
}

export async function storeLotAssignment(id: string, fileId: string, assignment?: ManualDestination) {
  await call(fileRoute(id, fileId), data('PATCH', { assignment: assignment ?? null }));
}

export async function storeLotPhotoCount(id: string, station: number, count: LotPhotoCount) {
  await call(`/${id}/fotos`, data('PATCH', { station, count }));
}

export async function storeLotReceiptDate(id: string, date: ReceiptDate) {
  await call(`/${id}/fecha`, data('PATCH', date));
}
