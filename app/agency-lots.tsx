'use client';

import { TransferBar, showCompletion } from './transfer-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, FormEvent } from 'react';
import { DOCUMENT_SLOTS, blankDocuments } from './documents';
import { downloadArchive } from './download-archive';
import { createLot, getLotFile, getLots, loadLot, LotRequestError, removeLot, removeLotFile, signInLot, signOutLot, storeLotAnalysis, storeLotAssignment, storeLotData, storeLotPhotoCount, storeLotReceiptDate, uploadLotFile } from './lot-client';
import { documentDestination, isLotPhoto, isRetryableAnalysis, lotDestinationIsAvailable, lotFileNeedsAnalysis, namedDestination, organizeSavedLot, PHOTO_ANALYSIS_VERSION } from './lot-analysis';
import type { Assignment, Destination, ManualDestination, Observation } from './lot-analysis';
import { LOT_DOCUMENT_MAX, LOT_FILE_ID, LOT_INPUT_ACCEPT, LOT_LIMIT, LOT_LIMIT_MESSAGE, LOT_MAX_BYTES, LOT_PHOTO_MAX, MIB, lotFileError, lotFileFormatError, photoStationIndices } from './lot-data';
import type { Lot, LotDataEdit, LotFile, LotStatus, LotSummary } from './lot-data';
import { LotAgencyEditor, LotStationEditor } from './lot-data-editor';
import { pickedFiles, readDrop } from './lot-input';
import type { PickedFile } from './lot-input';
import { photoForDisplay } from './lot-photo-display';
import { agencyFolderName, photoRoleLabel } from './organizer';
import type { ExportStation, ParsedStation } from './organizer';
import { readPdfText, readReceipt, readReceiptDate } from './receipt';
import type { ReceiptDate } from './receipt-date';

const card = 'min-w-0 rounded-2xl border border-[#dedbd4] bg-white p-4 sm:p-6';
const button = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-[#d8d6cf] bg-white px-4 py-2 text-sm font-bold hover:bg-[#f7f6f2] disabled:opacity-50 disabled:cursor-not-allowed';
const primary = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-[#d7193f] px-4 py-2 text-sm font-bold text-white hover:bg-[#b91435] disabled:bg-[#a9a5a0] disabled:cursor-not-allowed';
const field = 'min-h-11 min-w-0 rounded-lg border border-[#d8d6cf] bg-white px-3 py-2 text-sm text-[#172033]';
const muted = 'text-sm leading-6 text-[#626a78]';

const statuses = {
  'not-ready': { label: 'Aún no está listo', icon: '×', colors: 'bg-[#fff0f1] text-[#a21936]' },
  review: { label: 'Descargable con pendientes', icon: '✓', colors: 'bg-[#fff1df] text-[#854000]' },
  ready: { label: 'Listo para descargar', icon: '✓', colors: 'bg-[#e9f7ed] text-[#17663f]' },
};

function LotStatusBadge({ status }: { status: LotStatus }) {
  const { label, icon, colors } = statuses[status];
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${colors}`}>
    <span aria-hidden="true" className="text-sm leading-none">{icon}</span>{label}
  </span>;
}

function LotDate({ value }: { value?: ReceiptDate }) {
  if (!value) return <span>Fecha de la boleta sin identificar</span>;
  const [year, month, day] = value.date.split('-');
  return <>{value.source === 'metadata' ? 'Fecha del PDF' : 'Fecha de la boleta'} <time className="font-semibold" dateTime={value.date}>{day}/{month}/{year}</time></>;
}

function LotStationHeading({ station }: { station: ParsedStation }) {
  const serial = station.serial.trim();
  const datamatrix = station.datamatrix.trim();
  const identifiers = [serial && `Serie ${serial}`, datamatrix && `Inventario ${datamatrix}`].filter(Boolean).join(' · ');
  return <h3 className="min-w-0 break-words font-black">
    {station.label}
    {identifiers && <span className="ml-2 text-sm font-normal text-[#626a78]"> {identifiers}</span>}
  </h3>;
}

function lotFromPage() {
  return window.location.hash.match(/^#lotes\/(.+)$/)?.[1] || '';
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Intenta nuevamente.';
}

function UploadArea({ label, text, accept, busy, multiple, onFiles }: {
  label: string;
  text: string;
  accept: string;
  busy: boolean;
  multiple?: boolean;
  onFiles: (files: Promise<PickedFile[]>) => void;
}) {
  const [over, setOver] = useState(false);
  function drop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setOver(false);
    if (!busy) onFiles(readDrop(event.dataTransfer));
  }
  return (
    <label onDragOver={(event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
      if (!busy) setOver(true);
    }} onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
    }} onDrop={drop} className={`block rounded-2xl border-2 border-dashed p-5 transition focus-within:border-[#d7193f] ${busy ? 'cursor-wait opacity-65' : 'cursor-pointer hover:border-[#d7193f] hover:bg-[#fff7f8]'} ${over ? 'border-[#d7193f] bg-[#fff7f8]' : 'border-[#cbc8c0] bg-[#faf9f6]'}`}>
      <input className="sr-only" type="file" aria-label={label} accept={accept} multiple={multiple} disabled={busy} onChange={(event) => {
        const files = pickedFiles(event.currentTarget.files || []);
        event.currentTarget.value = '';
        if (files.length) onFiles(Promise.resolve(files));
      }} />
      <div className="flex items-center gap-4">
        <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white text-xl font-black shadow-sm">↑</span>
        <div className="min-w-0">
          <span className="block font-bold">{label}</span>
          <span className={`mt-1 block ${muted}`}>{text}</span>
        </div>
      </div>
    </label>
  );
}

export default function AgencyLots() {
  const [id, setId] = useState(lotFromPage);
  const [lots, setLots] = useState<LotSummary[]>();
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function refresh() {
    try {
      setLots(await getLots());
      setLocked(false);
    } catch (error) {
      if (error instanceof LotRequestError && error.status === 401) {
        setLocked(true);
        setLots(undefined);
        return;
      }
      setError(errorMessage(error));
    }
  }

  useEffect(() => {
    const update = () => {
      setId(lotFromPage());
      setError('');
      void refresh();
    };
    update();
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password') || '');
    setBusy(true);
    setError('');
    try {
      await signInLot(password);
      await refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function erase(lot: LotSummary) {
    const name = lot.agencyName || agencyFolderName(lot.agencyCode, '');
    if (!window.confirm(`¿Eliminar el lote de ${name} y todos sus archivos guardados?`)) return;
    setBusy(true);
    setError('');
    try {
      await removeLot(lot.id);
      await refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-7 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black tracking-tight sm:text-4xl">Lotes de agencia</h1>
        {lots && <button className={button} type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await signOutLot(); setError(''); setLots(undefined); setLocked(true); }
          catch (error) { setError(errorMessage(error)); }
          finally { setBusy(false); }
        }}>Cerrar sesión</button>}
      </div>
      {error && <p role="alert" className="mt-4 text-sm font-semibold text-[#b91435]">{error}</p>}
      {locked ? <form onSubmit={login} className={`mt-6 grid max-w-lg gap-3 ${card}`}>
        <h2 className="text-xl font-black">Organizador automático</h2>
        <label className="grid gap-2 text-sm font-semibold">Contraseña
          <input name="password" type="password" autoComplete="current-password" minLength={8} maxLength={8} required className={field} />
        </label>
        <button className={`${primary} justify-self-start`} disabled={busy}>{busy ? 'Ingresando…' : 'Ingresar'}</button>
      </form> : !lots ? <p className={`mt-4 ${muted}`} role="status">{error ? 'Intenta abrir de nuevo el Organizador automático.' : 'Abriendo lotes…'}</p>
        : LOT_FILE_ID.test(id) ? <Workspace key={id} id={id} onSessionExpired={() => { setLots(undefined); setLocked(true); }} /> : <>
          <NewLot full={lots.length >= LOT_LIMIT} />
          <section className={`mt-5 ${card}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-black">Lotes guardados</h2>
              <p className={muted}>{lots.length} de {LOT_LIMIT} lotes</p>
            </div>
            {lots.length ? <ul className="mt-2 divide-y divide-[#eeeae5]">
              {lots.map((lot) => {
                const name = lot.agencyName || agencyFolderName(lot.agencyCode, '');
                return <li key={lot.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 break-words">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold">{name}</h3>
                      <LotStatusBadge status={lot.status} />
                    </div>
                    <p className={muted}><LotDate value={lot.receiptDate} /></p>
                    <p className={muted}>{lot.agencyCode ? `Agencia ${lot.agencyCode} · ` : ''}{lot.fileCount} archivos · {sizeInMb(lot.bytes)} de {sizeInMb(LOT_MAX_BYTES)}</p>
                  </div>
                  <div className="flex gap-2">
                    <a className={button} href={`#lotes/${lot.id}`} aria-label={`Editar ${name}`}>Editar</a>
                    <button className={button} type="button" disabled={busy} aria-label={`Eliminar ${name}`} onClick={() => void erase(lot)}>Eliminar</button>
                  </div>
                </li>;
              })}
            </ul> : <p className={`mt-2 ${muted}`}>Aún no hay lotes guardados.</p>}
          </section>
        </>}
    </div>
  );
}

function sizeInMb(bytes: number) {
  const megabytes = bytes / MIB;
  return bytes > 0 && megabytes < 0.1 ? 'Menos de 0.1 MB' : `${new Intl.NumberFormat('es-GT', { maximumFractionDigits: 1 }).format(megabytes)} MB`;
}

function NewLot({ full }: { full: boolean }) {
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState('');

  async function start(input: Promise<PickedFile[]>) {
    setProgress(0);
    setError('');
    try {
      const picked = await input;
      if (picked.length !== 1 || !/\.pdf$/i.test(picked[0].file.name)) throw new Error('Selecciona una boleta de servicio en PDF.');
      const { file } = picked[0];
      const validation = lotFileError('entrada', file.name, file.size);
      if (validation) throw new Error(validation);
      const receipt = await readReceipt(file).catch(() => { throw new Error('No se pudo leer el PDF de la boleta.'); });
      if (!receipt.stations.length) throw new Error('No se detectaron cajas en este PDF. Usa la boleta que contiene la tabla de estaciones.');
      setProgress(65);
      const { id } = await createLot(receipt, file.name);
      setProgress(100);
      await showCompletion();
      window.location.hash = `lotes/${id}`;
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setProgress(undefined);
    }
  }

  return (
    <section className={`mt-6 grid gap-5 sm:grid-cols-[1fr_1.3fr] ${card}`}>
      <div>
        <h2 className="text-xl font-black">1. Boleta de servicio</h2>
        <p className={`mt-2 ${muted}`}>La boleta identifica la agencia y las cajas.</p>
      </div>
      <div>
        {full ? <p className={muted}>{LOT_LIMIT_MESSAGE}</p> : progress !== undefined ? <TransferBar value={progress} /> : <UploadArea label="Boleta de Servicio de agencia" text="Selecciona o arrastra el PDF de referencia" accept=".pdf,application/pdf" busy={false} onFiles={start} />}
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-[#b91435]">{error}</p>}
      </div>
    </section>
  );
}

function destinationValue(destination: ManualDestination | undefined) {
  if (!destination) return '';
  return destination.kind === 'photo' ? `${destination.station}:${destination.role}` : destination.kind;
}

function Workspace({ id, onSessionExpired }: { id: string; onSessionExpired: () => void }) {
  const [receipt, setReceipt] = useState<Lot>();
  const [busy, setBusy] = useState<string | { progress: number }>('Abriendo lote…');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [postDownload, setPostDownload] = useState<number>();
  const [reloadForAnalysis, setReloadForAnalysis] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [preview, setPreview] = useState<{ name: string; url?: string; original?: string; error?: string }>();
  const [frontPicker, setFrontPicker] = useState<{ file: LotFile; stations: number[] }>();
  const previewRef = useRef<HTMLDialogElement>(null);
  const reviewRef = useRef<HTMLDialogElement>(null);
  const frontPickerRef = useRef<HTMLDialogElement>(null);
  const deleteRef = useRef<HTMLDialogElement>(null);
  const previewUrls = useRef(new Set<string>());
  const previewRequest = useRef(0);
  const checkedReceiptDates = useRef(new Set<string>());
  const sources = useMemo(() => receipt?.files || [], [receipt]);
  const { stations, stationIndices, plan, facts, overrides, warnings, status } = useMemo(() => organizeSavedLot(receipt), [receipt]);

  async function run(label: string | { progress: number }, task: () => Promise<void>) {
    setBusy(label);
    setMessage('');
    setError('');
    try {
      await task();
    } catch (error) {
      if (error instanceof LotRequestError && error.status === 401) onSessionExpired();
      else setError(errorMessage(error));
    } finally {
      setBusy('');
    }
  }

  async function recoverReceiptDate(lot: Lot, active: () => boolean) {
    if (!active() || lot.receiptDate?.source === 'service') return lot;
    const file = organizeSavedLot(lot).plan.documents.boleta?.file;
    if (!file || !/\.pdf$/i.test(file.name) || checkedReceiptDates.current.has(file.id)) return lot;
    try {
      const date = await readReceiptDate(await getLotFile(id, file));
      if (!active()) return lot;
      if (date && (!lot.receiptDate || date.source === 'service')) {
        await storeLotReceiptDate(id, date);
        checkedReceiptDates.current.add(file.id);
        return await loadLot(id);
      }
      checkedReceiptDates.current.add(file.id);
    } catch (error) {
      if (error instanceof LotRequestError && error.status === 401) throw error;
    }
    return lot;
  }

  async function analyze(lot: Lot, active = () => true, start = 0) {
    if (!active()) return;
    setReceipt(lot);
    const stations = photoStationIndices(lot).map((index) => lot.stations[index]);
    const pending = lot.files.filter(lotFileNeedsAnalysis);
    let findings: Record<string, Observation> = {};
    let hasSavedFindings = false;
    const unavailable: string[] = [];
    let readerUnavailable = false;
    let reader: ReturnType<typeof import('./lot-photo-reader')['createPhotoReader']> | undefined;

    async function saveFindings() {
      if (!active() || !Object.keys(findings).length) return;
      await storeLotAnalysis(id, findings);
      findings = {};
      hasSavedFindings = true;
    }

    async function record(fileId: string, observation: Observation) {
      findings[fileId] = { ...observation, version: PHOTO_ANALYSIS_VERSION };
      if (Object.keys(findings).length >= 8) await saveFindings();
    }

    try {
      for (const [index, source] of pending.entries()) {
        if (!active()) return;
        setBusy({ progress: start + (97 - start) * index / pending.length });
        const explicit = namedDestination(source, stations);
        if (explicit) {
          await record(source.id, { destination: explicit });
          continue;
        }
        const photo = isLotPhoto(source.name);
        if (photo && !reader && !readerUnavailable) {
          try {
            reader = (await import('./lot-photo-reader')).createPhotoReader(stations);
          } catch {
            readerUnavailable = true;
          }
        }
        if (photo && readerUnavailable) continue;
        let file: File;
        try {
          file = await getLotFile(id, source);
        } catch (error) {
          if (error instanceof LotRequestError && error.status === 401) throw error;
          unavailable.push(source.name);
          continue;
        }
        let observation: Observation;
        try {
          if (photo && reader) {
            const fresh = await reader.read(file);
            observation = {
              ...fresh,
              ...(source.observation?.match && !fresh.match && !fresh.destination ? { match: source.observation.match } : {}),
            };
          } else {
            const text = await readPdfText(file, 1);
            const role = documentDestination(text);
            observation = role ? { destination: { kind: role } } : { warning: 'No se identificó el tipo de documento.' };
          }
        } catch {
          observation = { retry: true, warning: photo ? 'No se pudo abrir la imagen para analizarla.' : 'No se pudo analizar el archivo.' };
        }
        await record(source.id, observation);
      }
    } finally {
      await reader?.close().catch(() => undefined);
    }
    if (!active()) return;
    await saveFindings();
    if (hasSavedFindings) lot = await loadLot(id);
    const updated = await recoverReceiptDate(lot, active);
    if (!active()) return;
    setReceipt(updated);
    setReloadForAnalysis(readerUnavailable);
    if (pending.length && !start && !readerUnavailable && !unavailable.length) {
      setBusy({ progress: 100 });
      await showCompletion();
    }
    const issues = [
      readerUnavailable && 'No se pudo cargar el analizador de fotos. Recarga la página para analizar los archivos guardados.',
      unavailable.length && `No se pudieron cargar para el análisis: ${unavailable.join(', ')}. Puedes volver a intentarlo.`,
    ].filter(Boolean);
    if (issues.length) setError(issues.join('\n'));
  }

  useEffect(() => {
    let open = true;
    const urls = previewUrls.current;
    const requests = previewRequest;
    void loadLot(id).then((lot) => analyze(lot, () => open))
      .catch((error) => {
        if (!open) return;
        if (error instanceof LotRequestError && error.status === 401) onSessionExpired();
        else setError(errorMessage(error));
      })
      .finally(() => { if (open) setBusy(''); });
    return () => {
      open = false;
      requests.current++;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (preview && !previewRef.current?.open) previewRef.current?.showModal();
  }, [preview]);

  useEffect(() => {
    if (reviewOpen && !reviewRef.current?.open) reviewRef.current?.showModal();
  }, [reviewOpen]);

  useEffect(() => {
    if (frontPicker && !frontPickerRef.current?.open) frontPickerRef.current?.showModal();
  }, [frontPicker]);

  const count = plan.boxes.reduce((sum, box) => sum + Object.keys(box).length, 0);
  const needed = plan.roles.reduce((sum, roles) => sum + roles.length, 0);
  const archiveName = receipt ? agencyFolderName(receipt.agencyCode, receipt.agencyName) : '';
  const hasResult = sources.length > 0;
  const analysisAction = reloadForAnalysis ? 'Recargar para reintentar' : sources.some((file) => isRetryableAnalysis(file.observation)) ? 'Reintentar análisis' : 'Actualizar archivos';
  const otherStations = receipt?.stations.flatMap((station, index) => stationIndices.includes(index) ? [] : [{ station, index }]) ?? [];
  const frontLabels = stations.map((station, index) => {
    const reused = plan.boxes[index].certificadora?.reused;
    return `${station.label} · Vista frontal${reused ? ' (foto reutilizada)' : ''}`;
  });
  const destinations: { target: Destination; label: string }[] = [
    ...stations.flatMap((station, index) => plan.roles[index].map((role) => ({
      target: { kind: 'photo', station: index, role } as const,
      label: role === 'certificadora' ? frontLabels[index] : `${station.label} · ${photoRoleLabel(role, plan.roles[index].length === 5)}`,
    }))),
    ...DOCUMENT_SLOTS.map(({ role, label }) => ({ target: { kind: role } as const, label })),
    { target: { kind: 'cableado' } as const, label: 'Estado de cableado' },
    { target: { kind: 'pantalla' } as const, label: 'Pantalla · excluir del ZIP' },
    { target: { kind: 'omit' } as const, label: 'Omitir del ZIP' },
  ];

  function availableFronts(fileId: string) {
    return frontLabels.flatMap((label, index) => lotDestinationIsAvailable(plan, {
      kind: 'photo', station: index, role: 'certificadora',
    }, fileId) ? [{ index, label }] : []);
  }

  function changeDestination(fileId: string, destination?: ManualDestination) {
    void run('Guardando asignación…', async () => {
      await storeLotAssignment(id, fileId, destination);
      const saved = await loadLot(id);
      setReceipt(destination?.kind === 'boleta' ? await recoverReceiptDate(saved, () => true) : saved);
    });
  }

  function togglePhotoCount(station: number) {
    void run('Guardando cantidad de fotos…', async () => {
      await storeLotPhotoCount(id, station, plan.roles[station].length === 5 ? 3 : 5);
      setReceipt(await loadLot(id));
    });
  }

  async function saveData(edit: LotDataEdit, revision: number) {
    let saved = false;
    await run('Guardando datos…', async () => {
      try {
        setReceipt(await storeLotData(id, edit, revision));
      } catch (error) {
        if (error instanceof LotRequestError && error.status === 409) setReceipt(await loadLot(id));
        throw error;
      }
      setMessage('Datos guardados.');
      saved = true;
    });
    return saved;
  }

  function openFrontPicker(file: LotFile) {
    const current = plan.boxes.flatMap(({ certificadora }, index) => certificadora?.file.id === file.id ? [{ index, reused: certificadora.reused }] : []);
    current.sort((a, b) => Number(Boolean(a.reused)) - Number(Boolean(b.reused)));
    setFrontPicker({ file, stations: current.map(({ index }) => index) });
  }

  function applyFrontPicker(picker: NonNullable<typeof frontPicker>) {
    const available = new Set(availableFronts(picker.file.id).map(({ index }) => index));
    const selected = picker.stations.filter((index) => available.has(index));
    if (!selected.length) return;
    changeDestination(picker.file.id, selected.length === 1
      ? { kind: 'photo', station: selected[0], role: 'certificadora' }
      : { kind: 'frontalMultiple', stations: selected });
    frontPickerRef.current?.close();
  }

  const pendingIds = new Set(plan.pending.map(({ id }) => id));
  const assigned = new Map<string, string[]>();
  const describe = (file: LotFile, label: string) => assigned.set(file.id, [...(assigned.get(file.id) || []), label]);
  for (const [index, box] of plan.boxes.entries()) {
    for (const role of plan.roles[index]) {
      const entry = box[role];
      if (entry) describe(entry.file, `${stations[index].label} · ${role === 'certificadora' ? 'Vista frontal' : photoRoleLabel(role, plan.roles[index].length === 5)}`);
    }
  }
  for (const entry of plan.screens) describe(entry.file, 'Pantalla excluida del ZIP');
  for (const entry of plan.cable) describe(entry.file, 'Estado de cableado');
  for (const { role, label } of DOCUMENT_SLOTS) {
    const entry = plan.documents[role];
    if (entry) describe(entry.file, label);
  }

  async function addFiles(input: Promise<PickedFile[]>) {
    const picked = await input;
    if (!receipt || !picked.length) return;
    const errors: string[] = [];
    let added = 0;
    setBusy({ progress: 0 });
    for (const [index, { file, sourcePath }] of picked.entries()) {
      if (file.name.startsWith('.') || file.name === 'Thumbs.db') continue;

      try {
        if (await uploadLotFile(id, file, sourcePath)) added++;
      } catch (error) {
        if (error instanceof LotRequestError && error.status === 401) throw error;
        errors.push(`${file.name}. ${errorMessage(error)}`);
      }
      setBusy({ progress: 60 * (index + 1) / picked.length });
    }
    if (added) await analyze(await loadLot(id), undefined, 60);
    if (!errors.length) {
      setBusy({ progress: 100 });
      await showCompletion();
    }
    if (errors.length) setError((previous) => [previous, ...errors].filter(Boolean).join('\n'));
  }

  async function showPreview(file: LotFile) {
    closePreview();
    const request = ++previewRequest.current;
    setPreview({ name: file.name });
    try {
      const original = await getLotFile(id, file);
      const display = await photoForDisplay(original).catch(() => original);
      if (previewRequest.current !== request) return;
      const originalUrl = URL.createObjectURL(original);
      const url = display === original ? originalUrl : URL.createObjectURL(display);
      previewUrls.current.add(originalUrl);
      previewUrls.current.add(url);
      setPreview({ name: file.name, url, original: originalUrl });
    } catch (error) {
      if (previewRequest.current !== request) return;
      if (error instanceof LotRequestError && error.status === 401) onSessionExpired();
      else setPreview({ name: file.name, error: errorMessage(error) });
    }
  }

  function closePreview() {
    previewRequest.current++;
    setPreview(undefined);
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
    previewUrls.current.clear();
  }

  function renderedFile(entry: Assignment | undefined) {
    if (!entry) return <span className="text-[#916736]">Pendiente</span>;
    return <span className="min-w-0 break-words">
      {isLotPhoto(entry.file.name) ? <button type="button" className="text-left underline decoration-[#b6bbc4] underline-offset-2" onClick={() => void showPreview(entry.file)}>{entry.file.name}</button> : entry.file.name}
      {entry.note && <span className="block text-xs text-[#626a78]">{entry.note}</span>}
    </span>;
  }

  async function download() {
    const latest = await loadLot(id);
    if (latest.revision !== receipt?.revision) {
      await analyze(latest);
      throw new Error('El lote cambió. Revisa el resultado actualizado antes de descargar.');
    }
    const contents = new Map<string, File>();
    const entries = [...plan.boxes.flatMap(box => Object.values(box)), ...Object.values(plan.documents), ...plan.cable];
    const total = new Set(entries.flatMap(entry => entry ? [entry.file.id] : [])).size;
    async function contentsFor(entry?: Assignment) {
      if (!entry) return null;
      const key = entry.file.id;
      let file = contents.get(key);
      if (!file) {
        file = await getLotFile(id, entry.file);
        contents.set(key, file);
        setBusy({ progress: 85 * contents.size / total });
      }
      return file;
    }
    const output: ExportStation[] = [];
    for (const [index, station] of stations.entries()) {
      const box = plan.boxes[index];
      output.push({ ...station, separateIdentifiers: plan.roles[index].length === 5, files: {
        certificadora: await contentsFor(box.certificadora),
        serie: await contentsFor(box.serie),
        ubicacion: await contentsFor(box.ubicacion),
        inventario: await contentsFor(box.inventario),
        ubicacionInventario: await contentsFor(box.ubicacionInventario),
      } });
    }
    const documents = blankDocuments();
    for (const { role } of DOCUMENT_SLOTS) documents[role] = await contentsFor(plan.documents[role]);
    const cable: File[] = [];
    for (const entry of plan.cable) {
      const file = await contentsFor(entry);
      if (file) cable.push(file);
    }
    await downloadArchive(archiveName, output, cable, documents, (percent) => setBusy({ progress: 85 + 0.14 * percent }), 'ESTADO CABLEADO');
    setBusy({ progress: 100 });
    await showCompletion();
    setPostDownload(latest.revision);
    deleteRef.current?.showModal();
  }

  async function remove(source: LotFile) {
    await removeLotFile(id, source);
    setReceipt(await loadLot(id));
  }

  if (!receipt) return <section className={`mt-6 ${card}`}>
    {error ? <><p role="alert" className="text-sm font-semibold text-[#b91435]">{error}</p><a className={`${button} mt-4`} href="#lotes">Volver a mis lotes</a></> : <p role="status">Abriendo lote…</p>}
  </section>;

  return (
    <div className="mt-6 grid gap-5">
      <section className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="break-words text-xl font-black">{archiveName}</h2>
              <LotStatusBadge status={status} />
            </div>
            <p className={`mt-1 ${muted}`}><LotDate value={receipt.receiptDate} /></p>
            <p className={`mt-1 ${muted}`}>{receipt.referenceName} · {stations.length} certificadoras · {needed} fotos requeridas</p>
          </div>
          <a href="#lotes" className={button}>Volver a mis lotes</a>
        </div>
        <div className="mt-3 grid gap-3">
          <LotAgencyEditor agencyCode={receipt.agencyCode} agencyName={receipt.agencyName} revision={receipt.revision} busy={Boolean(busy)}
            onSave={(fields, revision) => saveData({ kind: 'agency', fields }, revision)} />
          <button type="button" className={`${button} justify-self-start`} disabled={Boolean(busy)} onClick={() => {
            if (reloadForAnalysis) window.location.reload();
            else void run('Actualizando…', async () => { await analyze(await loadLot(id)); });
          }}>{analysisAction}</button>
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-3 text-xl font-black">2. Fotos y documentos</h2>
        <UploadArea label="Subir fotos y archivos" text="Haz clic o arrastra aquí las fotos de certificadoras, el cableado y los documentos." accept={LOT_INPUT_ACCEPT} multiple busy={Boolean(busy)} onFiles={(files) => run({ progress: 0 }, () => addFiles(files))} />
        <p className={`mt-2 ${muted}`}>{sizeInMb(receipt.bytes)} de {sizeInMb(LOT_MAX_BYTES)} usados · {sizeInMb(LOT_PHOTO_MAX)} por foto · {sizeInMb(LOT_DOCUMENT_MAX)} por documento</p>
        {typeof busy === 'string' && busy && <p role="status" className="mt-3 text-sm font-semibold" aria-live="polite">{busy}</p>}
        {error && <p role="alert" className="mt-3 whitespace-pre-line text-sm font-semibold text-[#b91435]">{error}</p>}
        {message && <p role="status" className="mt-3 text-sm font-semibold text-[#17663f]">{message}</p>}
      </section>

      {(hasResult || receipt.stations.length > 0) && <section className={card}>
        <h2 className="text-xl font-black">Resultado del análisis</h2>
        <p className={`mt-1 ${muted}`}>{count}/{needed} fotos de certificadoras · {plan.cable.length} de cableado · {Object.keys(plan.documents).length}/{DOCUMENT_SLOTS.length} documentos</p>
        {hasResult && warnings.length > 0 && <details className="mt-4 rounded-xl bg-[#fff8e7] p-4 text-sm text-[#795410]" open>
          <summary className="cursor-pointer font-bold">Advertencias ({warnings.length})</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        </details>}

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {stations.map((station, index) => <article key={stationIndices[index]} className="min-w-0 rounded-xl border border-[#e5e1d9] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <LotStationHeading station={station} />
              <button className={button} type="button" disabled={Boolean(busy)} onClick={() => togglePhotoCount(index)} aria-label={`Usar ${plan.roles[index].length === 5 ? '3' : '5'} fotos en ${station.label}`}>
                {plan.roles[index].length === 5 ? 'Usar 3 fotos' : 'Usar 5 fotos'}
              </button>
            </div>
            <div className="mt-2">
              <LotStationEditor station={station} revision={receipt.revision} busy={Boolean(busy)}
                onSave={(fields, revision) => saveData({ kind: 'station', index: stationIndices[index], fields }, revision)} />
            </div>
            <dl className="mt-2 grid gap-2 text-sm">
              {plan.roles[index].map((role) => <div key={role}>
                <dt className="font-semibold">{role === 'certificadora' ? 'Vista frontal' : photoRoleLabel(role, plan.roles[index].length === 5)}</dt>
                <dd>{renderedFile(plan.boxes[index][role])}</dd>
              </div>)}
            </dl>
          </article>)}
          <article className="min-w-0 rounded-xl border border-[#e5e1d9] p-3">
            <h3 className="font-black">Estado de cableado</h3>
            {plan.cable.length ? <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
              {plan.cable.map((entry) => <li key={entry.file.id}>{renderedFile(entry)}</li>)}
            </ol> : <p className={muted}>Sin fotos identificadas.</p>}
          </article>
          <article className="min-w-0 rounded-xl border border-[#e5e1d9] p-3">
            <h3 className="font-black">Pantallas descartadas ({plan.screens.length})</h3>
            <p className={muted}>Se excluyen del ZIP. Puedes reasignarlas en «Revisar archivos».</p>
            <ul className="mt-2 space-y-1 text-sm">{plan.screens.map(entry => <li key={entry.file.id}>{renderedFile(entry)}</li>)}</ul>
          </article>
          <article className="min-w-0 rounded-xl border border-[#e5e1d9] p-3">
            <h3 className="font-black">Documentos</h3>
            <dl className="mt-2 grid gap-2 text-sm">{DOCUMENT_SLOTS.map(({ role, label }) => <div key={role}>
              <dt className="font-semibold">{label}</dt><dd>{renderedFile(plan.documents[role])}</dd>
            </div>)}</dl>
          </article>
        </div>

        {otherStations.length > 0 && <details className="mt-4 rounded-xl border border-[#e5e1d9] p-3">
          <summary className="cursor-pointer text-sm font-bold">Otras cajas de la boleta ({otherStations.length})</summary>
          <p className={`mt-1 ${muted}`}>Si alguna caja requiere fotos, agrega su número de serie o DATAMATRIX.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {otherStations.map(({ station, index }) => <article key={index} className="min-w-0 rounded-xl border border-[#e5e1d9] p-3">
              <LotStationHeading station={station} />
              <div className="mt-2">
                <LotStationEditor station={station} revision={receipt.revision} busy={Boolean(busy)}
                  onSave={(fields, revision) => saveData({ kind: 'station', index, fields }, revision)} />
              </div>
            </article>)}
          </div>
        </details>}

        {hasResult && <details className="mt-4 rounded-xl border border-[#e5e1d9] p-3" open={plan.pending.length ? true : undefined}>
          <summary className="cursor-pointer text-sm font-bold">Revisar archivos{plan.pending.length ? ` (${plan.pending.length} pendientes)` : ''}</summary>
          <ul className="mt-2 divide-y divide-[#eeeae5]">
            {[...plan.pending, ...sources.filter(({ id }) => !pendingIds.has(id))].map((source) => {
              const manual = overrides[source.id];
              const photo = isLotPhoto(source.name);
              const chooseMultiple = photo && (manual?.kind === 'frontalMultiple' || availableFronts(source.id).length > 1);
              const choices = destinations.filter(({ target }) => {
                if (!lotDestinationIsAvailable(plan, target, source.id)) return false;
                if (target.kind === 'omit') return true;
                if (target.kind === 'photo' || target.kind === 'pantalla' || target.kind === 'cableado') return photo;
                return !lotFileFormatError(target.kind, source.name);
              });
              return (
                <li key={source.id} className="grid min-w-0 items-start gap-2 py-3 text-sm sm:grid-cols-[1fr_minmax(12rem,18rem)_auto]">
                  <div className="min-w-0">
                    <strong className="break-all">{photo ? <button type="button" className="text-left underline" onClick={() => void showPreview(source)}>{source.name}</button> : source.name}</strong>
                    <p className={muted}>{assigned.get(source.id)?.join(' / ') || (manual?.kind === 'omit' ? 'Omitido'
                      : facts[source.id]?.warning || (facts[source.id]?.front ? 'Vista frontal sin caja confirmada' : 'Pendiente de asignar'))}</p>
                  </div>
                  <div className="grid min-w-0 gap-1">
                    <select className={field} aria-label={`Destino de ${source.name}`} disabled={Boolean(busy)} value={destinationValue(manual)} onChange={(event) => {
                      const value = event.target.value;
                      if (value === 'frontalMultiple') openFrontPicker(source);
                      else changeDestination(source.id, choices.find(({ target }) => destinationValue(target) === value)?.target);
                    }}>
                      <option value="">{pendingIds.has(source.id) && !manual ? 'Asignar a…' : 'Detección automática'}</option>
                      {chooseMultiple && <option value="frontalMultiple">{manual?.kind === 'frontalMultiple' ? `Vista frontal en ${manual.stations.length} cajas` : 'Vista frontal en varias cajas…'}</option>}
                      {choices.map(({ target, label }) => <option key={destinationValue(target)} value={destinationValue(target)}>{label}</option>)}
                    </select>
                    {manual?.kind === 'frontalMultiple' && <button type="button" className="min-h-10 justify-self-start text-sm font-semibold text-[#9b2341] underline underline-offset-2" disabled={Boolean(busy)} onClick={() => openFrontPicker(source)}>Editar cajas</button>}
                  </div>
                  <button type="button" className="min-h-11 justify-self-start px-2 font-semibold text-[#9b2341]" disabled={Boolean(busy)} aria-label={`Quitar ${source.name}`} onClick={() => run('Quitando archivo…', () => remove(source))}>Quitar</button>
                </li>
              );
            })}
          </ul>
        </details>}
      </section>}

      {typeof busy === 'object' ? <section className={`sticky bottom-3 z-20 shadow-lg ${card}`}>
        <TransferBar value={busy.progress} />
      </section> : hasResult && <section className={`sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 shadow-lg ${card}`}>
        <p className="min-w-0 break-words font-bold">{archiveName}.zip</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={Boolean(busy) || status === 'not-ready'} onClick={() => {
            if (status === 'review') setReviewOpen(true);
            else void run({ progress: 0 }, download);
          }}>Descargar ZIP</button>
        </div>
      </section>}

      <dialog ref={reviewRef} aria-labelledby="lot-review-title" onClose={() => setReviewOpen(false)} className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white p-5 shadow-xl backdrop:bg-[#172033]/60">
        <h2 id="lot-review-title" className="text-xl font-black">Revisar la entrega</h2>
        <p className={`mt-2 ${muted}`}>El ZIP incluirá los archivos asignados.</p>
        <ul className="mt-3 max-h-[40vh] list-disc space-y-1 overflow-y-auto pl-5 text-sm">{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className={button} type="button" onClick={() => reviewRef.current?.close()}>Volver a revisar</button>
          <button className={primary} type="button" onClick={() => { reviewRef.current?.close(); void run({ progress: 0 }, download); }}>Descargar de todas formas</button>
        </div>
      </dialog>

      <dialog ref={deleteRef} aria-labelledby="lot-delete-title" onClose={() => setPostDownload(undefined)} className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white p-5 shadow-xl backdrop:bg-[#172033]/60">
        <h2 id="lot-delete-title" className="text-xl font-black">¿Ya guardaste el ZIP?</h2>
        <p className={`mt-2 ${muted}`}>Cuando confirmes que el ZIP está en tus descargas, puedes eliminar el lote y sus archivos guardados.</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className={button} type="button" onClick={() => deleteRef.current?.close()}>Conservar lote</button>
          <button className={primary} type="button" disabled={postDownload === undefined || Boolean(busy)} onClick={() => {
            if (postDownload === undefined) return;
            const revision = postDownload;
            deleteRef.current?.close();
            void run('Eliminando lote…', async () => {
              await removeLot(id, revision);
              window.location.hash = 'lotes';
            });
          }}>Eliminar lote</button>
        </div>
      </dialog>

      <dialog ref={frontPickerRef} aria-labelledby="lot-front-picker-title" onClose={() => setFrontPicker(undefined)} className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl backdrop:bg-[#172033]/60">
        {frontPicker && <form onSubmit={(event) => { event.preventDefault(); applyFrontPicker(frontPicker); }}>
          <h2 id="lot-front-picker-title" className="text-xl font-black">Vista frontal en varias cajas</h2>
          <p className={`mt-1 break-all ${muted}`}>{frontPicker.file.name}</p>
          <fieldset className="mt-3 grid">
            <legend className="sr-only">Cajas para la vista frontal</legend>
            {availableFronts(frontPicker.file.id).map(({ index, label }) => <label key={index} className="flex min-h-11 items-center gap-3 border-b border-[#eeeae5] py-2 text-sm font-semibold">
              <input type="checkbox" className="size-5 accent-[#d7193f]" checked={frontPicker.stations.includes(index)} onChange={(event) => {
                const checked = event.target.checked;
                setFrontPicker((current) => current && ({ ...current, stations: checked ? [...current.stations, index] : current.stations.filter((value) => value !== index) }));
              }} />
              {label}
            </label>)}
          </fieldset>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button className={button} type="button" onClick={() => frontPickerRef.current?.close()}>Cancelar</button>
            <button className={primary} type="submit" disabled={!frontPicker.stations.length}>Asignar vista frontal</button>
          </div>
        </form>}
      </dialog>

      <dialog ref={previewRef} onClose={closePreview} aria-label="Vista previa de la foto" className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-3xl rounded-2xl bg-white p-4 shadow-xl backdrop:bg-[#172033]/60">
        {preview && <>
          <div className="mb-3 flex items-center justify-between gap-4">
            <p className="min-w-0 break-all font-bold">{preview.name}</p>
            <button type="button" className={button} onClick={() => previewRef.current?.close()}>Cerrar</button>
          </div>
          {preview.error ? <p role="alert" className={muted}>{preview.error}</p> : preview.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="mx-auto max-h-[65vh] max-w-full object-contain" src={preview.url} alt={`Vista previa de ${preview.name}`} onError={() => setPreview((current) => current && ({ ...current, error: 'Este navegador no pudo mostrar la imagen. Puedes descargar el archivo original.' }))} />
          ) : <p role="status" className={muted}>Abriendo foto…</p>}
          {preview.original && <a className={`${button} mt-3`} href={preview.original} download={preview.name}>Descargar imagen original</a>}
        </>}
      </dialog>
    </div>
  );
}
