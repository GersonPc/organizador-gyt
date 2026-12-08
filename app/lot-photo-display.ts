export async function photoForDisplay(file: File): Promise<Blob> {
  if (!/\.hei[cf]$/i.test(file.name)) return file;
  const { heicTo } = await import('heic-to');
  return heicTo({ blob: file, type: 'image/jpeg', quality: 0.94 });
}

export async function drawLotPhoto(file: File, maximum: number) {
  let image: CanvasImageSource;
  let width: number;
  let height: number;
  let release: () => void;
  try {
    const bitmap = await createImageBitmap(file);
    image = bitmap;
    width = bitmap.width;
    height = bitmap.height;
    release = () => bitmap.close();
  } catch {
    // A native <img> also handles formats that some browsers do not decode
    // via createImageBitmap. Convert HEIC locally when native loading fails.
    const img = new Image();
    let url = URL.createObjectURL(file);
    const load = (source: string) => new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('No se pudo abrir la imagen.'));
      img.src = source;
    });
    try {
      try {
        await load(url);
      } catch {
        URL.revokeObjectURL(url);
        const converted = await photoForDisplay(file);
        if (converted === file) throw new Error('No se pudo abrir la imagen.');
        url = URL.createObjectURL(converted);
        await load(url);
      }
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
    image = img;
    width = img.naturalWidth;
    height = img.naturalHeight;
    release = () => URL.revokeObjectURL(url);
  }
  try {
    const scale = Math.min(1, maximum / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No se pudo abrir la imagen.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, context };
  } finally {
    release();
  }
}
