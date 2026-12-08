export type ReceiptDate = { date: string; source: 'service' | 'metadata' };

const months = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const datePattern = `(\\d{1,2})\\s*[/.\\-]\\s*(\\d{1,2})\\s*[/.\\-]\\s*(\\d{4})\\b|`
  + `(\\d{1,2})\\s+DE\\s+(${months.join('|')}|SETIEMBRE)\\s+(?:DEL?\\s+)?(\\d{4})\\b|`
  + `(\\d{4})\\s*-\\s*(\\d{1,2})\\s*-\\s*(\\d{1,2})\\b`;

function calendarDate(year: string, month: string, day: string) {
  const value = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : undefined;
}

export function receiptDateFromText(text: string): ReceiptDate | undefined {
  const normalized = text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
  const labels = [
    'FECHA\\s+(?:DE\\s+)?(?:FINALIZAD[OA]|FINALIZACION|FIN|TERMINACION)',
    'FECHA\\s+(?:DE\\s+(?:LA\\s+)?)?(?:SERVICIO|BOLETA|VISITA|MANTENIMIENTO|INICIO)',
    'FECHA',
  ];
  for (const label of labels) {
    const pattern = new RegExp(`\\b${label}\\s*[:|]?\\s*(?:${datePattern})`, 'g');
    for (const [, day, month, year, wordDay, wordMonth, wordYear, isoYear, isoMonth, isoDay] of normalized.matchAll(pattern)) {
      const date = day ? calendarDate(year, month, day)
        : wordDay ? calendarDate(wordYear, String(months.indexOf(wordMonth === 'SETIEMBRE' ? 'SEPTIEMBRE' : wordMonth) + 1), wordDay)
        : calendarDate(isoYear, isoMonth, isoDay);
      if (date) return { date, source: 'service' };
    }
  }
}

export function receiptDateFromMetadata(...values: unknown[]): ReceiptDate | undefined {
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const parts = value.trim().match(/^(?:D:)?(\d{4})(\d{2})(\d{2})(?=\d|$)/)
      || value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?=T|$)/i);
    const date = parts && calendarDate(parts[1], parts[2], parts[3]);
    if (date) return { date, source: 'metadata' };
  }
}

export function validReceiptDate(value: unknown): value is ReceiptDate {
  if (!value || typeof value !== 'object') return false;
  const { date, source } = value as Partial<ReceiptDate>;
  if (typeof date !== 'string' || (source !== 'service' && source !== 'metadata')) return false;
  const parts = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return Boolean(parts && calendarDate(parts[1], parts[2], parts[3]));
}
