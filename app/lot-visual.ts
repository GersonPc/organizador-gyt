// Follow narrow contrasting strips in both directions. A wall seam has only
// one edge, and a straight screen frame has almost no lateral displacement.
export const SIDE = 256;
export function hasCablePath(pixels: Uint8ClampedArray) {
  const gray = new Uint8Array(SIDE * SIDE);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (pixels[i*4] + 2*pixels[i*4+1] + pixels[i*4+2]) / 4;
  }
  for (const transpose of [false, true]) {
    let previous = new Map<number, { row: number; center: number }>();
    for (let row = 0; row < SIDE; row++) {
      const sample = (x: number) => gray[transpose ? x*SIDE+row : row*SIDE+x];
      const current = new Map<number, { row: number; center: number }>();
      for (let x = 2; x < SIDE-11; x++) {
        const edge = sample(x-1) - sample(x);
        if (Math.abs(edge) < 25) continue;
        const sign = Math.sign(edge);
        for (let width = 1; width <= 9; width++) {
          const center = x + (width >> 1);
          if (sign*(sample(x+width)-sample(x+width-1)) < 25
            || sign*(sample(x-2)-sample(center)) < 42
            || sign*(sample(x+width+1)-sample(center)) < 42) continue;
          let start = { row, center };
          for (let k = center-2; k <= center+2; k++) {
            const candidate = previous.get(k);
            if (candidate && candidate.row < start.row) start = candidate;
          }
          current.set(center, start);
          if (row-start.row >= 44 && Math.abs(center-start.center) >= 9) return true;
          break;
        }
      }
      previous = current;
    }
  }
  return false;
}

export function screenText(text: string) {
  const words = text.replace(/\s+/g, ' ');
  return /\b(?:ACTIVAR WINDOWS|ACTIVATE WINDOWS|SIMBOLO DEL SISTEMA|COMMAND PROMPT|WINDOWS POWERSHELL|CONFIGURACION IP DE WINDOWS|WINDOWS IP CONFIGURATION|PRESIONE CTRL|PRESS CTRL|ADMINISTRADOR DE TAREAS|TASK MANAGER|PAPELERA DE RECICLAJE|RECYCLE BIN|BARRA DE TAREAS)\b/.test(words)
    || /\b(?:ARCHIVO EDITAR VER|FILE EDIT VIEW|ESCRIBE AQUI PARA BUSCAR|TYPE HERE TO SEARCH|NUEVA PESTANA|NEW TAB)\b/.test(words);
}

// Look for a luminous display surrounded by a darker bezel or room.
export function hasDisplay(pixels: Uint8ClampedArray, wordCount: number) {
  if (wordCount < 10) return false;
  const light = (x: number, y: number) => pixels[(y*SIDE+x)*4+1];
  let rows = 0;
  for (let y=40; y<216; y+=4) {
    let left = 0, right = 255;
    while (left<110 && light(left,y)<165) left++;
    while (right>145 && light(right,y)<165) right--;
    if (left<5 || right>250 || right-left<125 || light(left-4,y)>90 || light(right+4,y)>90) continue;
    let bright = 0;
    for (let x=left; x<=right; x++) if (light(x,y)>155) bright++;
    if (bright > (right-left)*0.65) rows++;
  }
  return rows >= 26;
}
