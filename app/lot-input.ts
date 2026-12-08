import { sourceFolder } from './lot-data';

export type PickedFile = { file: File; sourcePath: string };

async function readEntry(entry: FileSystemEntry): Promise<PickedFile[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    return [{ file, sourcePath: sourceFolder(entry.fullPath.split('/').slice(0, -1).join('/')) }];
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const entries: FileSystemEntry[] = [];
    let page: FileSystemEntry[];
    do {
      page = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      entries.push(...page);
    } while (page.length);
    return (await Promise.all(entries.map(readEntry))).flat();
  }
  return [];
}

export function pickedFiles(files: Iterable<File>): PickedFile[] {
  return Array.from(files, (file) => ({
    file, sourcePath: sourceFolder(file.webkitRelativePath.split('/').slice(0, -1).join('/')),
  }));
}

export async function readDrop(data: DataTransfer) {
  const files = pickedFiles(data.files);
  const items = Array.from(data.items).filter((item) => item.kind === 'file');
  const entries = items.map((item) => item.webkitGetAsEntry?.());
  if (!entries.some((entry) => entry?.isDirectory)) return files;
  return (await Promise.all(items.map((item, index) => {
    const entry = entries[index];
    if (entry) return readEntry(entry);
    const file = item.getAsFile();
    return file ? pickedFiles([file]) : [];
  }))).flat();
}
