import { parseBoletaText, stationParts } from './organizer.ts';
import { pdfPageText } from './pdf-text.ts';
import { receiptDateFromText } from './receipt-date.ts';
import type { ParsedBoleta, ParsedStation } from './organizer.ts';

export type ReceiptCell = { str: string; transform: number[]; hasEOL: boolean; width?: number };
type Point = { text: string; x: number; y: number; center: number };

function tableRows(points: Point[]) {
  const rows: { y: number; items: Point[] }[] = [];
  for (const point of [...points].sort((a, b) => b.y - a.y)) {
    const last = rows.at(-1);
    if (last && last.y - point.y <= 2.8) last.items.push(point);
    else rows.push({ y: point.y, items: [point] });
  }
  return rows.map(({ y, items }) => ({
    y, items, text: [...items].sort((a, b) => a.x - b.x).map(({ text }) => text).join(' ').trim(),
  }));
}

function labelBesideFields(points: Point[], fieldX: number) {
  const rows = tableRows(points.filter(({ center }) => center < fieldX - 3));
  const index = rows.findIndex(({ text }) => /^(?:(?:AUTOCAJA|CAJA)(?=\b|\d)|AUTOBANCO\b|BACKUP\b)/i.test(text));
  if (index < 0) return;
  const row = rows[index];
  if (!/^(?:AUTOCAJA|CAJA)$/i.test(row.text)) return row.text;
  const continuation = rows[index + 1];
  if (continuation && row.y - continuation.y <= 18 && /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(continuation.text)
    && !/^(?:AUTOCAJA|CAJA)\b/i.test(continuation.text)) {
    return `${row.text} ${continuation.text}`;
  }
}

function stationTable(page: ReceiptCell[]) {
  const points = page.map(({ str, transform, width = 0 }) => ({
    text: str.replace(/\|/g, ' ').trim(), x: transform[4], y: transform[5], center: transform[4] + width / 2,
  }))
    .filter(({ text }) => text);
  const allRows = tableRows(points);
  const start = allRows.find(({ text }) => /\bDATOS\s+(?:DE\s+)?EQUIPOS\b/i.test(text));
  if (!start) return [];
  const end = allRows.find(({ y, text }) => y < start.y && /\b(?:MANTENIMIENTO\s+PREVENTIVO|OBSERVACIONES)\b/i.test(text));
  const table = points.filter(({ y }) => y < start.y && y > (end?.y ?? 0));
  const hosts = table.filter(({ text }) => /^HOSTNAME\b/i.test(text)).sort((a, b) => a.x - b.x);
  const lanes: Point[][] = [];
  for (const host of hosts) {
    const previous = lanes.at(-1);
    if (previous && host.x - previous[0].x <= 20) previous.push(host);
    else lanes.push([host]);
  }
  const result: { station: ParsedStation; y: number; x: number }[] = [];
  const starts = lanes.map((lane, index) => index ? lane[0].x - (lane[0].x - lanes[index - 1][0].x) / 3 : -Infinity);
  for (const [laneIndex, lane] of lanes.entries()) {
    const inLane = table.filter(({ center }) => center >= starts[laneIndex] && center < (starts[laneIndex + 1] ?? Infinity));
    lane.sort((a, b) => b.y - a.y);
    for (const [index, host] of lane.entries()) {
      const before = lane[index - 1];
      const after = lane[index + 1];
      const top = before ? (host.y + before.y) / 2 : start.y;
      const bottom = after ? (host.y + after.y) / 2 : end?.y ?? 0;
      const block = inLane.filter(({ y }) => y <= top && y > bottom);
      const rows = tableRows(block);
      const hostRow = rows.find(({ text }) => /\bHOSTNAME\b/i.test(text));
      const ipRow = rows.find(({ text }) => /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(text));
      const hostname = hostRow?.text.match(/\bHOSTNAME\s*:?\s+([A-Z0-9_-]+)/i)?.[1] || '';
      const ip = ipRow?.text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0] || '';
      const label = labelBesideFields(block, host.x);
      const hostnameCaja = hostname.match(/CAJA(\d+)$/i)?.[1];
      if (!label && !hostnameCaja) continue;
      const text = rows.map((row) => row.text).join('\n');
      const serial = text.match(/\bNO\.?\s*(?:DE\s+)?SERIE\s*:?\s*(\d{5,})/i)?.[1] || '';
      const datamatrix = text.match(/\bDATAMATRIX\s*:?\s*(GTC[A-Z0-9-]+)/i)?.[1].toUpperCase() || '';
      result.push({ x: host.x, y: host.y, station: {
        hostname, ip, label: stationParts(label || `CAJA ${Number(hostnameCaja)}`).folder, serial, datamatrix,
      } });
    }
  }
  return result.sort((a, b) => Math.abs(a.y - b.y) <= 4 ? a.x - b.x : b.y - a.y).map(({ station }) => station);
}

export function parseReceiptPages(pages: ReceiptCell[][], fileName: string): ParsedBoleta {
  const text = pages.map((items) => items.map((item) => `${item.str}${item.hasEOL ? '\n' : ' '}`).join('')).join('\n');
  const orderedText = pages.map(pdfPageText).join('\n');
  const receiptDate = receiptDateFromText(orderedText);
  const fallback = { ...parseBoletaText(orderedText, fileName), receiptDate };
  const stations = pages.flatMap(stationTable);
  if (!stations.length || stations.length < fallback.stations.length) return fallback;
  const agency = text.replace(/\|/g, ' ').replace(/\s+/g, ' ')
    .match(/\bAGENCIA\s+(\d{1,5})\s+(.+?)\s+DIRECCI[ÓO]N\b/i);
  const warnings = fallback.warnings.filter((warning) => !warning.startsWith('La cantidad de hostnames')
    && !warning.startsWith('Hay certificadoras') && !warning.startsWith('La boleta contiene más campos')
    && !warning.startsWith('No se identificó el nombre de algunas cajas')
    && !(agency && warning.startsWith('Revisa el código')));
  if (stations.some(({ serial, datamatrix }) => Boolean(serial) !== Boolean(datamatrix))) {
    warnings.push('Hay certificadoras con solo número de serie o código DATAMATRIX. Revisa el dato faltante.');
  }
  return {
    agencyCode: agency?.[1].padStart(3, '0') || fallback.agencyCode,
    agencyName: agency?.[2].trim() || fallback.agencyName,
    stations, warnings, receiptDate,
  };
}
