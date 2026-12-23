import { DurableObject } from 'cloudflare:workers';
import { timingSafeEqual } from 'node:crypto';
import {
  LOT_API, LOT_FILE_ID, LOT_LIMIT, LOT_LIMIT_MESSAGE, LOT_MAX_BYTES, MIB, editLotReceipt, lotFileError, lotImageType, sourceFolder,
} from '../app/lot-data.ts';
import type { Lot, LotDataEdit, LotFile, LotPhotoCount, LotReceipt, LotSummary } from '../app/lot-data.ts';
import { canSaveLotAnalysis, organizeSavedLot, PHOTO_ANALYSIS_VERSION, preservePhotoAssignments } from '../app/lot-analysis.ts';
import type { ManualDestination, Observation } from '../app/lot-analysis.ts';
import type { ParsedBoleta } from '../app/organizer.ts';
import { validReceiptDate } from '../app/receipt-date.ts';

interface Env { LOT_PASSWORD?: string }

const CHUNK_SIZE = 512 * 1024;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const LOGIN_WINDOW = 15 * 60 * 1000;
const MAX_UPLOADS = 3;
const STALE_UPLOAD_MS = 15 * 60 * 1000;
const SESSION_COOKIE = 'gyt_lotes';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const encoder = new TextEncoder();
const sha = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const digest = async (value: string) => hex(await sha(value));
const photoDigest = async (bytes: ArrayBuffer) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
const error = (message: string, status: number) => json({ message }, status);
const missing = () => error('El lote o archivo ya no existe.', 404);
const unsigned = () => error('Ingresa la contraseña del Organizador automático.', 401);
const empty = (extraHeaders: Record<string, string> = {}) => new Response(null, { status: 204, headers: { ...headers, ...extraHeaders } });
const cookie = (value: string, duration: number) => `${SESSION_COOKIE}=${value}; Path=${LOT_API}; HttpOnly; Secure; SameSite=Strict; Max-Age=${duration}`;
const serialText = (value: unknown, length = 240): value is string => typeof value === 'string' && value.length <= length;

interface SavedLotRow {
  id: string;
  receipt: string;
  reference_name: string;
  agency_code: string;
  agency_name: string;
  revision: number;
  changed_at: number;
  bytes: number;
  file_count: number;
  [key: string]: SqlStorageValue;
}

interface SavedFileRow {
  id: string;
  name: string;
  size: number;
  source_path: string;
  started_at: number;
  observation: string | null;
  assignment: string | null;
  [key: string]: SqlStorageValue;
}

async function readJson(request: Request, maximum: number): Promise<unknown> {
  const length = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(length) || length < 1 || length > maximum) return null;
  return request.json().catch(() => null);
}

function validReceipt(value: unknown): value is ParsedBoleta {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as Partial<ParsedBoleta>;
  return serialText(receipt.agencyCode) && serialText(receipt.agencyName)
    && (receipt.receiptDate === undefined || validReceiptDate(receipt.receiptDate))
    && Array.isArray(receipt.warnings) && receipt.warnings.length <= 100 && receipt.warnings.every((item) => serialText(item, 600))
    && Array.isArray(receipt.stations) && receipt.stations.length > 0 && receipt.stations.length <= 200
    && receipt.stations.every((item) => item && [item.hostname, item.ip, item.label, item.serial, item.datamatrix].every((field) => serialText(field)));
}

function validIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 200;
}

function validDataEdit(value: unknown): value is LotDataEdit {
  if (!value || typeof value !== 'object') return false;
  const edit = value as Partial<LotDataEdit>;
  if (edit.kind === 'agency') return serialText(edit.fields?.agencyCode) && serialText(edit.fields?.agencyName);
  if (edit.kind !== 'station' || !validIndex(edit.index) || !edit.fields) return false;
  const { label, ip, serial, datamatrix } = edit.fields;
  return serialText(label) && Boolean(label.trim()) && serialText(label.trim().toUpperCase())
    && serialText(ip) && serialText(serial) && serialText(datamatrix);
}

function validAssignment(value: unknown): value is ManualDestination {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<ManualDestination>;
  if (item.kind === 'photo') return validIndex(item.station) && ['certificadora', 'serie', 'ubicacion', 'inventario', 'ubicacionInventario'].includes(item.role ?? '');
  if (item.kind === 'frontalMultiple') return Array.isArray(item.stations) && item.stations.length >= 2
    && item.stations.length <= 200 && item.stations.every(validIndex) && new Set(item.stations).size === item.stations.length;
  return item.kind !== undefined && ['boleta', 'informe', 'word', 'cableado', 'pantalla', 'omit'].includes(item.kind);
}

function validObservation(value: unknown): value is Observation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Observation;
  return (item.destination === undefined || (validAssignment(item.destination) && (item.destination as ManualDestination).kind !== 'frontalMultiple'))
    && (item.match === undefined || (item.match && validIndex(item.match.station) && Number.isFinite(item.match.size)
      && (item.match.serialSize === undefined || Number.isFinite(item.match.serialSize))
      && (item.match.inventorySize === undefined || Number.isFinite(item.match.inventorySize))))
    && (item.version === undefined || item.version === 2 || item.version === 3 || item.version === 4 || item.version === PHOTO_ANALYSIS_VERSION)
    && (item.front === undefined || typeof item.front === 'boolean')
    && (item.cable === undefined || typeof item.cable === 'boolean')
    && (item.retry === undefined || item.retry === true)
    && (item.capturedAt === undefined || Number.isFinite(item.capturedAt))
    && (item.warning === undefined || serialText(item.warning, 300));
}

function summary(row: SavedLotRow, receipt: ParsedBoleta, status: LotSummary['status']): LotSummary {
  return {
    id: row.id, agencyCode: row.agency_code, agencyName: row.agency_name, referenceName: row.reference_name,
    revision: row.revision, changedAt: row.changed_at, bytes: row.bytes, fileCount: row.file_count,
    receiptDate: receipt.receiptDate, status,
  };
}

function listedFile(row: SavedFileRow): LotFile {
  return {
    id: row.id, name: row.name, kind: 'entrada', size: row.size, sourcePath: row.source_path,
    uploadedAt: new Date(row.started_at).toISOString(), revision: String(row.started_at),
    observation: row.observation ? JSON.parse(row.observation) as Observation : undefined,
    assignment: row.assignment ? JSON.parse(row.assignment) as ManualDestination : undefined,
  };
}

export class LotesAlmacen extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly indexingPhotos = new Map<string, Promise<void>>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, password_version TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS attempts (origin TEXT PRIMARY KEY, remaining INTEGER NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS lots (
        id TEXT PRIMARY KEY, receipt TEXT NOT NULL, reference_name TEXT NOT NULL,
        agency_code TEXT NOT NULL, agency_name TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1, changed_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY, lot_id TEXT NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
        name TEXT NOT NULL, size INTEGER NOT NULL, source_path TEXT NOT NULL,
        started_at INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0,
        observation TEXT, assignment TEXT
      );
      CREATE INDEX IF NOT EXISTS files_lot ON files(lot_id);
      CREATE TABLE IF NOT EXISTS chunks (
        file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE, sequence INTEGER NOT NULL,
        data BLOB NOT NULL, PRIMARY KEY (file_id, sequence)
      );
      CREATE TABLE IF NOT EXISTS photo_hashes (
        file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
        lot_id TEXT NOT NULL, fingerprint TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS photo_hashes_lot ON photo_hashes(lot_id, fingerprint);
      CREATE TABLE IF NOT EXISTS photo_modes (
        lot_id TEXT NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
        station INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (lot_id, station)
      );
    `);
  }

  private touch(id: string) {
    this.sql.exec('UPDATE lots SET revision = revision + 1, changed_at = ? WHERE id = ?', Date.now(), id);
  }

  private async sessionId(request: Request) {
    const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)gyt_lotes=([a-f0-9]{64})(?:;|$)/)?.[1];
    return token ? digest(token) : undefined;
  }

  private async signIn(request: Request, password: string) {
    const body = await readJson(request, 512) as { password?: unknown } | null;
    if (typeof body?.password !== 'string' || body.password.length !== 8) {
      return error('Ingresa la contraseña de ocho caracteres.', 400);
    }
    const now = Date.now();
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const [origin, expected, supplied] = await Promise.all([digest(ip), sha(password), sha(body.password)]);
    const correct = timingSafeEqual(expected, supplied);
    const result = this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM attempts WHERE expires <= ?', now);
      this.sql.exec('DELETE FROM sessions WHERE expires <= ?', now);
      const rate = this.sql.exec<{ remaining: number }>('SELECT remaining FROM attempts WHERE origin = ?', origin).toArray()[0];
      if (rate && rate.remaining < 1) return 429;
      if (!correct) {
        this.sql.exec(`INSERT INTO attempts VALUES (?, 7, ?) ON CONFLICT(origin) DO UPDATE SET remaining = remaining - 1`, origin, now + LOGIN_WINDOW);
        return 401;
      }
      this.sql.exec('DELETE FROM attempts WHERE origin = ?', origin);
      return 200;
    });
    if (result === 429) return error('Hubo demasiados intentos. Prueba otra vez en 15 minutos.', 429);
    if (result === 401) return error('La contraseña es incorrecta.', 401);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    this.sql.exec('INSERT INTO sessions VALUES (?, ?, ?)', await digest(token), hex(expected), now + SESSION_SECONDS * 1000);
    return empty({ 'Set-Cookie': cookie(token, SESSION_SECONDS) });
  }

  async fetch(request: Request) {
    const password = this.env.LOT_PASSWORD;
    if (!password || password.length !== 8) return error('El acceso al Organizador automático aún no está configurado.', 503);
    const path = new URL(request.url).pathname.slice(LOT_API.length).split('/').filter(Boolean);
    const [id, section, fileId, ...extra] = path;
    const { method } = request;
    if (id === 'sesion' && path.length === 1 && method === 'POST') return this.signIn(request, password);
    const session = await this.sessionId(request);
    if (!session || !this.sql.exec(
      'SELECT 1 FROM sessions WHERE id = ? AND expires > ? AND password_version = ?', session, Date.now(), await digest(password),
    ).toArray().length) return unsigned();

    if (id === 'sesion' && path.length === 1 && method === 'DELETE') {
      this.sql.exec('DELETE FROM sessions WHERE id = ?', session);
      return empty({ 'Set-Cookie': cookie('', 0) });
    }

    if (!path.length) {
      if (method === 'GET') return json(this.rows().map((row) => this.lotData(row).summary));
      if (method === 'POST') return this.createLot(request);
    }

    if (!id || !LOT_FILE_ID.test(id) || extra.length) return missing();
    if (path.length === 1) {
      if (method === 'GET') return this.getLot(id);
      if (method === 'PATCH') return this.saveLotData(id, request);
      if (method === 'DELETE') return this.deleteLot(id, request.headers.get('If-Match'));
    }
    if (path.length === 2 && section === 'analisis' && method === 'PATCH') return this.saveAnalysis(id, request);
    if (path.length === 2 && section === 'fotos' && method === 'PATCH') return this.savePhotoCount(id, request);
    if (path.length === 2 && section === 'fecha' && method === 'PATCH') return this.saveReceiptDate(id, request);
    if (section !== 'archivos' || !fileId || !LOT_FILE_ID.test(fileId)) return missing();
    if (method === 'POST') return this.reserveUpload(request, id, fileId);
    if (method === 'PUT') return this.upload(request, id, fileId);
    if (method === 'GET') return this.readFile(id, fileId, request.headers.get('If-Match'));
    if (method === 'DELETE') {
      if (request.headers.get('X-Cancelar-Carga') === '1') {
        this.sql.exec('DELETE FROM files WHERE lot_id = ? AND id = ? AND ready = 0', id, fileId);
        return empty();
      }
      const removed = this.sql.exec('DELETE FROM files WHERE lot_id = ? AND id = ? RETURNING id', id, fileId).toArray();
      if (!removed.length) return missing();
      this.touch(id);
      return empty();
    }
    if (method === 'PATCH') return this.saveAssignment(id, fileId, request);
    return missing();
  }

  private rows(id?: string) {
    return this.sql.exec<SavedLotRow>(`
      SELECT l.*, COALESCE(SUM(CASE WHEN f.ready = 1 THEN f.size ELSE 0 END), 0) AS bytes,
        COUNT(CASE WHEN f.ready = 1 THEN 1 END) AS file_count
      FROM lots l LEFT JOIN files f ON f.lot_id = l.id
      WHERE (? IS NULL OR l.id = ?) GROUP BY l.id ORDER BY changed_at DESC, l.id
    `, id ?? null, id ?? null).toArray();
  }

  private async createLot(request: Request) {
    const data = await readJson(request, 256 * 1024) as { receipt?: unknown; referenceName?: unknown } | null;
    if (!validReceipt(data?.receipt) || !serialText(data?.referenceName) || !data.referenceName) {
      return error('No se pudieron validar los datos de la boleta.', 400);
    }
    const { referenceName } = data;
    const { agencyCode, agencyName, stations, warnings, receiptDate } = data.receipt;
    const receipt = { agencyCode, agencyName, stations, warnings, receiptDate };
    const id = crypto.randomUUID();
    const inserted = this.sql.exec(`
      INSERT INTO lots (id, receipt, reference_name, agency_code, agency_name, changed_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM lots) < ? RETURNING id
    `, id, JSON.stringify(receipt), referenceName, receipt.agencyCode, receipt.agencyName, Date.now(), LOT_LIMIT).toArray();
    if (!inserted.length) return error(LOT_LIMIT_MESSAGE, 409);
    return json({ id }, 201);
  }

  private getLot(id: string) {
    const [row] = this.rows(id);
    if (!row) return missing();
    const data = this.lotData(row);
    const lot: Lot = { ...data.receipt, ...data.summary, files: data.files, photoCounts: data.photoCounts };
    return json(lot);
  }

  private lotData(row: SavedLotRow) {
    const receipt = JSON.parse(row.receipt) as LotReceipt;
    const evidence = this.lotEvidence(row.id);
    const { status } = organizeSavedLot({ ...receipt, ...evidence });
    return { receipt, ...evidence, summary: summary(row, receipt, status) };
  }

  private lotEvidence(id: string) {
    const files = this.sql.exec<SavedFileRow>('SELECT * FROM files WHERE lot_id = ? AND ready = 1 ORDER BY started_at, id', id).toArray().map(listedFile);
    const modes = this.sql.exec<{ station: number; count: LotPhotoCount }>('SELECT station, count FROM photo_modes WHERE lot_id = ?', id).toArray();
    return { files, photoCounts: Object.fromEntries(modes.map(({ station, count }) => [station, count])) };
  }

  private async saveLotData(id: string, request: Request) {
    const edit = await readJson(request, 4096);
    if (!validDataEdit(edit)) return error('Revisa los datos que deseas guardar.', 400);
    const changed = this.ctx.storage.transactionSync(() => {
      const [row] = this.rows(id);
      if (!row) return missing();
      if (request.headers.get('If-Match') !== String(row.revision)) {
        return error('El lote cambió desde que abriste el editor. Vuelve a abrirlo para revisar los datos actuales.', 409);
      }
      const receipt = JSON.parse(row.receipt) as LotReceipt;
      if (edit.kind === 'station' && !receipt.stations[edit.index]) return missing();
      const updated = editLotReceipt(receipt, edit);
      if (edit.kind === 'station') {
        const observations = preservePhotoAssignments({ ...receipt, ...this.lotEvidence(id) }, updated);
        for (const [fileId, observation] of observations) {
          this.sql.exec('UPDATE files SET observation = ? WHERE lot_id = ? AND id = ?', JSON.stringify(observation), id, fileId);
        }
      }
      this.sql.exec('UPDATE lots SET receipt = ?, agency_code = ?, agency_name = ? WHERE id = ?',
        JSON.stringify(updated), updated.agencyCode, updated.agencyName, id);
      this.touch(id);
    });
    return changed ?? this.getLot(id);
  }

  private async saveReceiptDate(id: string, request: Request) {
    const date = await readJson(request, 512);
    if (!validReceiptDate(date)) return error('La fecha de la boleta no es válida.', 400);
    return this.ctx.storage.transactionSync(() => {
      const [row] = this.sql.exec<{ receipt: string }>('SELECT receipt FROM lots WHERE id = ?', id).toArray();
      if (!row) return missing();
      const receipt = JSON.parse(row.receipt) as LotReceipt;
      if (!receipt.receiptDate || (receipt.receiptDate.source === 'metadata' && date.source === 'service')) {
        const receiptDate = { date: date.date, source: date.source };
        this.sql.exec('UPDATE lots SET receipt = ? WHERE id = ?', JSON.stringify({ ...receipt, receiptDate }), id);
        this.touch(id);
      }
      return empty();
    });
  }

  private async savePhotoCount(id: string, request: Request) {
    const value = await readJson(request, 512) as { station?: unknown; count?: unknown } | null;
    if (!validIndex(value?.station) || (value.count !== 3 && value.count !== 5)) return error('No se pudo validar la cantidad de fotos.', 400);
    const { station, count } = value;
    return this.ctx.storage.transactionSync(() => {
      if (!this.sql.exec('SELECT 1 FROM lots WHERE id = ?', id).toArray().length) return missing();
      this.sql.exec('INSERT INTO photo_modes VALUES (?, ?, ?) ON CONFLICT(lot_id, station) DO UPDATE SET count = excluded.count', id, station, count);
      this.touch(id);
      return empty();
    });
  }

  private async indexExistingPhotos(id: string) {
    const files = this.sql.exec<SavedFileRow>(`
      SELECT f.* FROM files f LEFT JOIN photo_hashes h ON h.file_id = f.id
      WHERE f.lot_id = ? AND f.ready = 1 AND h.file_id IS NULL
    `, id).toArray();
    for (const { id: fileId, name, size } of files) {
      if (!lotImageType(name)) continue;
      const bytes = new Uint8Array(size);
      let filled = 0;
      for (const row of this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM chunks WHERE file_id = ? ORDER BY sequence', fileId)) {
        if (filled + row.data.byteLength > size) break;
        bytes.set(new Uint8Array(row.data), filled);
        filled += row.data.byteLength;
      }
      if (filled !== size) continue;
      const fingerprint = await photoDigest(bytes.buffer);
      this.sql.exec(`
        INSERT OR IGNORE INTO photo_hashes (file_id, lot_id, fingerprint)
        SELECT id, lot_id, ? FROM files WHERE id = ? AND ready = 1
      `, fingerprint, fileId);
    }
  }

  private async ensurePhotoIndex(id: string) {
    let pending = this.indexingPhotos.get(id);
    if (!pending) {
      pending = this.indexExistingPhotos(id).finally(() => this.indexingPhotos.delete(id));
      this.indexingPhotos.set(id, pending);
    }
    await pending;
  }

  private deleteLot(id: string, version: string | null) {
    return this.ctx.storage.transactionSync(() => {
      const lot = this.sql.exec<{ revision: number }>('SELECT revision FROM lots WHERE id = ?', id).toArray()[0];
      if (!lot) return missing();
      if (version && version !== String(lot.revision)) return error('El lote cambió después de descargar. Revísalo antes de eliminarlo.', 409);
      this.sql.exec('DELETE FROM lots WHERE id = ?', id);
      return empty();
    });
  }

  private async reserveUpload(request: Request, id: string, fileId: string) {
    const body = await readJson(request, 4096) as { name?: unknown; size?: unknown; sourcePath?: unknown; fingerprint?: unknown } | null;
    const { name, size, sourcePath, fingerprint } = body || {};
    if (typeof name !== 'string' || typeof size !== 'number' || !serialText(sourcePath, 400)) return error('El nombre o tamaño del archivo no es válido.', 400);
    const folder = sourceFolder(sourcePath);
    const validation = lotFileError('entrada', name, size);
    if (validation) return error(validation, 400);
    if (fingerprint !== undefined && (!lotImageType(name) || typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint))) {
      return error('No se pudo comprobar la huella de la imagen.', 400);
    }
    if (lotImageType(name)) await this.ensurePhotoIndex(id);
    const now = Date.now();
    const reserved = this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM files WHERE ready = 0 AND started_at < ?', now - STALE_UPLOAD_MS);
      if (!this.sql.exec('SELECT 1 FROM lots WHERE id = ?', id).toArray().length) return 404;
      if (fingerprint && this.sql.exec('SELECT 1 FROM photo_hashes WHERE lot_id = ? AND fingerprint = ? LIMIT 1', id, fingerprint).toArray().length) return 200;
      if (this.sql.exec('SELECT 1 FROM files WHERE id = ?', fileId).toArray().length) return 409;
      const { total } = this.sql.exec<{ total: number }>('SELECT COALESCE(SUM(size), 0) AS total FROM files WHERE lot_id = ?', id).one();
      if (total + size > LOT_MAX_BYTES) return 413;
      const { pending } = this.sql.exec<{ pending: number }>('SELECT COUNT(*) AS pending FROM files WHERE ready = 0').one();
      if (pending >= MAX_UPLOADS) return 429;
      this.sql.exec('INSERT INTO files (id, lot_id, name, size, source_path, started_at) VALUES (?, ?, ?, ?, ?, ?)', fileId, id, name, size, folder, now);
      if (fingerprint) this.sql.exec('INSERT INTO photo_hashes VALUES (?, ?, ?)', fileId, id, fingerprint);
      return 201;
    });
    if (reserved === 404) return missing();
    if (reserved === 409) return error('Ya hay una carga para este archivo.', 409);
    if (reserved === 413) return error(`Este archivo superaría los ${LOT_MAX_BYTES / MIB} MB del lote.`, 413);
    if (reserved === 429) return error('Hay otras cargas en curso. Intenta nuevamente en un momento.', 429);
    if (reserved === 200) return json({ duplicate: true });
    return json({ reserved: true }, 201);
  }

  private async upload(request: Request, id: string, fileId: string) {
    const size = Number(request.headers.get('Content-Length'));
    if (!Number.isSafeInteger(size) || size < 1) return error('El tamaño del archivo no es válido.', 400);
    const saved = this.sql.exec<{ size: number; started_at: number; name: string; fingerprint: string | null }>(
      'SELECT f.size, f.started_at, f.name, h.fingerprint FROM files f LEFT JOIN photo_hashes h ON h.file_id = f.id WHERE f.id = ? AND f.lot_id = ? AND f.ready = 0', fileId, id,
    ).toArray()[0];
    if (!saved || saved.size !== size) return error('Vuelve a agregar el archivo para iniciar la carga.', 409);
    try {
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength !== size) {
        this.sql.exec('DELETE FROM files WHERE id = ? AND ready = 0', fileId);
        return error('El archivo se recibió incompleto.', 400);
      }
      const fingerprint = lotImageType(saved.name) ? await photoDigest(buffer) : undefined;
      if (saved.fingerprint && saved.fingerprint !== fingerprint) {
        this.sql.exec('DELETE FROM files WHERE id = ? AND ready = 0', fileId);
        return error('El contenido del archivo cambió durante la carga.', 400);
      }
      return this.ctx.storage.transactionSync(() => {
        if (!this.sql.exec('SELECT 1 FROM files WHERE id = ? AND ready = 0 AND started_at = ?', fileId, saved.started_at).toArray().length) return missing();
        if (fingerprint && this.sql.exec(`
          SELECT 1 FROM photo_hashes h JOIN files f ON f.id = h.file_id
          WHERE h.lot_id = ? AND h.fingerprint = ? AND h.file_id <> ? AND f.ready = 1 LIMIT 1
        `, id, fingerprint, fileId).toArray().length) {
          this.sql.exec('DELETE FROM files WHERE id = ?', fileId);
          return json({ duplicate: true });
        }
        if (fingerprint && !saved.fingerprint) this.sql.exec('INSERT INTO photo_hashes VALUES (?, ?, ?)', fileId, id, fingerprint);
        for (let offset = 0; offset < size; offset += CHUNK_SIZE) {
          this.sql.exec('INSERT INTO chunks VALUES (?, ?, ?)', fileId, offset / CHUNK_SIZE, buffer.slice(offset, offset + CHUNK_SIZE));
        }
        this.sql.exec('UPDATE files SET ready = 1 WHERE id = ?', fileId);
        this.touch(id);
        return json({ uploaded: true }, 201);
      });
    } catch (failure) {
      this.sql.exec('DELETE FROM files WHERE id = ? AND ready = 0', fileId);
      throw failure;
    }
  }

  private readFile(id: string, fileId: string, version: string | null) {
    const file = this.sql.exec<SavedFileRow>('SELECT * FROM files WHERE lot_id = ? AND id = ? AND ready = 1', id, fileId).toArray()[0];
    if (!file) return missing();
    if (version && version !== String(file.started_at)) return error('Actualiza el lote y vuelve a intentar.', 412);
    let sequence = 0;
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (sequence * CHUNK_SIZE >= file.size) {
          controller.close();
          return;
        }
        const chunk = this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM chunks WHERE file_id = ? AND sequence = ?', fileId, sequence++).toArray()[0];
        if (!chunk) {
          controller.error(new Error('El archivo ya no está disponible.'));
          return;
        }
        controller.enqueue(new Uint8Array(chunk.data));
      },
    });
    return new Response(body, { headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'Content-Length': String(file.size) } });
  }

  private async saveAnalysis(id: string, request: Request) {
    const data = await readJson(request, 64 * 1024) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return error('No se pudo guardar el análisis.', 400);
    return this.ctx.storage.transactionSync(() => {
      if (!this.sql.exec('SELECT 1 FROM lots WHERE id = ?', id).toArray().length) return missing();
      let changes = 0;
      for (const [fileId, value] of Object.entries(data)) {
        const encoded = JSON.stringify(value);
        if (LOT_FILE_ID.test(fileId) && validObservation(value) && encoded.length <= 1200) {
          const [file] = this.sql.exec<{ observation: string | null }>(
            'SELECT observation FROM files WHERE lot_id = ? AND id = ? AND ready = 1', id, fileId,
          ).toArray();
          const previous = file?.observation ? JSON.parse(file.observation) as Observation : undefined;
          if (file && canSaveLotAnalysis(previous, value)) {
            changes += this.sql.exec('UPDATE files SET observation = ? WHERE lot_id = ? AND id = ?', encoded, id, fileId).rowsWritten;
          }
        }
      }
      if (changes) this.touch(id);
      return empty();
    });
  }

  private async saveAssignment(id: string, fileId: string, request: Request) {
    const body = await readJson(request, 4096) as { assignment?: unknown } | null;
    const assignment = body?.assignment;
    if (assignment !== null && !validAssignment(assignment)) {
      return error('No se pudo validar el destino.', 400);
    }
    return this.ctx.storage.transactionSync(() => {
      let saved = assignment;
      if (assignment?.kind === 'frontalMultiple') {
        const [lot] = this.sql.exec<{ revision: number }>('SELECT revision FROM lots WHERE id = ?', id).toArray();
        if (!lot) return missing();
        saved = { kind: 'frontalMultiple', stations: assignment.stations, order: lot.revision + 1 };
      }
      const changed = this.sql.exec(
        'UPDATE files SET assignment = ? WHERE lot_id = ? AND id = ? AND ready = 1 RETURNING id',
        saved ? JSON.stringify(saved) : null, id, fileId,
      ).toArray();
      if (!changed.length) return missing();
      this.touch(id);
      return empty();
    });
  }
}
