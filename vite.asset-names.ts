// Tesseract loads its model by the original language filename.
export function localAssetName({ names }: { names: string[] }) {
  return names.includes('eng.traineddata.gz') ? 'ocr/[name][extname]' : 'assets/[name]-[hash][extname]';
}
