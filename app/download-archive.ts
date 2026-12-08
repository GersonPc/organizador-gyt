import { addDocumentsToZip } from './documents.ts';
import type { DocumentFiles } from './documents.ts';
import { addPhotosToZip } from './organizer.ts';
import type { ExportStation } from './organizer.ts';

export async function downloadArchive(
  name: string,
  stations: ExportStation[],
  cableFiles: File[],
  documents: DocumentFiles,
  onProgress?: (percent: number) => void,
  cableFolder?: string,
) {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  await addDocumentsToZip(zip, documents);
  await addPhotosToZip(zip, stations, cableFiles, cableFolder);
  const blob = await zip.generateAsync(
    { type: 'blob', compression: 'STORE', streamFiles: true },
    ({ percent }) => onProgress?.(Math.round(percent)),
  );
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${name}.zip`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
