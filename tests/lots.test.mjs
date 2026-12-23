import assert from 'node:assert/strict';
import test from 'node:test';
import { canSaveLotAnalysis, looksLikeCertifierFront, lotDestinationIsAvailable, lotFileNeedsAnalysis, matchPhotoIdentifiers, organizeLot, organizeSavedLot, preservePhotoAssignments } from '../app/lot-analysis.ts';
import { editLotReceipt, lotFileError, lotFileFormatError, LOT_LIMIT, LOT_MAX_BYTES, MIB } from '../app/lot-data.ts';
import { agencyFolderName, photoOutputName } from '../app/organizer.ts';
import { receiptDateFromMetadata, receiptDateFromText, validReceiptDate } from '../app/receipt-date.ts';
import { parseReceiptPages } from '../app/receipt-layout.ts';

const station = (number) => ({
  label: `CAJA ${number}`, hostname: `AG001CAJA${number}`, ip: `10.0.0.${number}`,
  serial: `12345${number}`, datamatrix: `GTC-CAJA-${number}`,
});
const file = (id, name, sourcePath = '') => ({ id, name, sourcePath, kind: 'entrada', size: 1, revision: '', uploadedAt: '' });

test('previous reading failures are retried without replacing a successful result with an error', () => {
  const legacy = { version: 2, warning: 'No se pudo analizar el archivo.' };
  const failure = { version: 3, retry: true, warning: 'No se pudo abrir la imagen para analizarla.' };
  const success = { version: 3, match: { station: 0, size: .12 } };
  const unmatched = { version: 3, warning: 'Etiqueta sin coincidencia clara en la boleta.' };
  const source = file('retry', 'IMG.jpg');
  assert(lotFileNeedsAnalysis({ ...source, observation: legacy }));
  assert(lotFileNeedsAnalysis({ ...source, observation: failure }));
  assert(!lotFileNeedsAnalysis({ ...source, observation: success }));
  assert(!lotFileNeedsAnalysis({ ...source, observation: unmatched }));
  assert(canSaveLotAnalysis(legacy, success));
  assert(canSaveLotAnalysis(failure, success));
  assert(!canSaveLotAnalysis(success, failure));
  assert(!canSaveLotAnalysis(failure, { ...success, version: 2 }));
});

test('a frontal flagged for review stays pending even if only one box lacks a frontal', () => {
  const stations = [station(1), station(2)];
  const files = [file('known', 'CAJA 1 Fotografia Certificadora.jpg'), file('uncertain', 'IMG.jpg')];
  const observation = { version: 3, front: true, warning: 'Falta confirmar la caja.' };
  const plan = organizeLot(stations, files, { uncertain: observation }, {});
  assert.equal(plan.boxes[1].certificadora, undefined);
  assert.deepEqual(plan.pending.map(file => file.id), ['uncertain']);
  assert.equal(plan.cable.length, 0);
});

test('unidentified photos from new analyses can be assigned manually from the pending list', () => {
  const stations = [station(1), station(2)];
  const files = [file('known', 'CAJA 1 Fotografia Certificadora.jpg'), file('front', 'IMG_1.jpg'), file('unidentified', 'IMG_2.jpg')];
  const observations = { front: { version: 4, front: true }, unidentified: { version: 4 } };
  const plan = organizeLot(stations, files, observations, {});
  const destination = { kind: 'photo', station: 1, role: 'certificadora' };
  assert.deepEqual(plan.pending.map(file => file.id), ['front', 'unidentified']);
  assert.equal(plan.cable.length, 0);
  assert(lotDestinationIsAvailable(plan, destination, 'front'));
  const chosen = organizeLot(stations, files, observations, { front: destination, unidentified: { kind: 'cableado' } });
  assert.equal(chosen.boxes[1].certificadora.file.id, 'front');
  assert.equal(chosen.cable[0].file.id, 'unidentified');
});

test('a receipt table keeps each serial and DATAMATRIX in its own column', () => {
  const row = (y, cells) => cells.map(([x, str], index) => ({
    str, transform: [1, 0, 0, 1, x, y], hasEOL: index === cells.length - 1,
  }));
  const pages = [[
    ...row(560, [[60, 'Agencia'], [133, '10'], [240, 'AGENCIA DE PRUEBA']]),
    ...row(551, [[60, 'Dirección'], [150, 'Calle de ejemplo']]),
    ...row(532, [[320, 'Fecha finalizado'], [452, '05/09/2026'], [61, 'Fecha inicio'], [173, '02/09/2026']]),
    ...row(513, [[61, 'Datos equipos']]),
    ...row(500, [[113, 'No. Serie'], [165, '|123451'], [275, '|No. Serie'], [322, '123452']]),
    ...row(490, [[113, 'HOSTNAME'], [165, '|AG001CAJA1'], [275, 'HOSTNAME'], [322, 'AG001CAJA2']]),
    ...row(480, [[80, 'CAJA'], [95, '1'], [114, 'IP'], [165, '10.0.0.1'], [239, 'CAJA 2'], [275, '1P'], [323, '|10.0.0.2']]),
    ...row(470, [[115, 'DATAMATRIX'], [165, 'GTC-CAJA-1'], [275, 'DATAMATRIX'], [322, 'GTC-CAJA-2']]),
    ...row(460, [[115, 'Usuario'], [275, 'Usuario']]),
    ...row(448, [[113, 'No. Serie'], [275, 'No. Serie']]),
    ...row(438, [[113, 'HOSTNAME'], [165, 'AG001CAJA3'], [275, 'HOSTNAME'], [322, 'AG001CAJA4']]),
    ...row(428, [[80, 'CAJA 3'], [165, '10.0.0.3'], [239, 'CAJA 4'], [323, '10.0.0.4']]),
    ...row(415, [[115, 'DATAMATRIX'], [275, 'DATAMATRIX']]),
    ...row(400, [[61, 'Mantenimiento Preventivo']]),
  ]];
  const receipt = parseReceiptPages(pages, 'AG 10 boleta Firmada.pdf');
  assert.equal(receipt.agencyCode, '010');
  assert.equal(receipt.agencyName, 'AGENCIA DE PRUEBA');
  assert.deepEqual(receipt.receiptDate, { date: '2026-09-05', source: 'service' });
  assert.deepEqual(receipt.stations, [station(1), station(2), ...[3, 4].map((n) => ({ ...station(n), serial: '', datamatrix: '' }))]);
});

test('a two-line box name stays in its column when the hostname and IP are empty', () => {
  const cell = (x, y, str, width = 10) => ({ str, transform: [1, 0, 0, 1, x, y], width, hasEOL: true });
  const page = [
    cell(85, 585, 'Datos equipos'),
    cell(160, 575, 'No. Serie'), cell(229, 575, '123451'), cell(367, 575, 'No. Serie'), cell(434, 575, '123452'),
    cell(160, 562, 'HOSTNAME'), cell(229, 562, 'AG001ADM1'), cell(367, 562, 'HOSTNAME'),
    cell(320, 555, 'CAJA', 20),
    cell(101, 549, 'CAJA ADM1', 48), cell(160, 549, 'IP'), cell(229, 549, '10.0.0.1'), cell(367, 549, 'IP'),
    cell(296, 542, 'DESHABILITADA', 66),
    cell(160, 535, 'DATAMATRIX'), cell(229, 535, 'GTC-UNO'), cell(367, 535, 'DATAMATRIX'), cell(434, 535, 'GTC-DOS'),
    cell(85, 508, 'Mantenimiento Preventivo'),
  ];
  const { stations, warnings } = parseReceiptPages([page], 'BOLETA DE SERVICIO 001 EJEMPLO.pdf');
  assert.deepEqual(stations, [
    { label: 'CAJA ADM1', hostname: 'AG001ADM1', ip: '10.0.0.1', serial: '123451', datamatrix: 'GTC-UNO' },
    { label: 'CAJA DESHABILITADA', hostname: '', ip: '', serial: '123452', datamatrix: 'GTC-DOS' },
  ]);
  assert.deepEqual(warnings, []);
  const front = photoOutputName(stations[1].label, stations[1].ip, 'certificadora', 'original.jpg');
  assert.equal(front, 'CAJA DESHABILITADA Fotografia Certificadora.jpg');
  const ordered = organizeLot(stations, [file('photo', front)], {}, {});
  assert.equal(ordered.boxes[1].certificadora.file.id, 'photo');
});

test('receipt dates require a calendar date and retain the local day in PDF metadata', () => {
  assert.deepEqual(receiptDateFromText('Fecha de servicio: 4 de diciembre de 2026'), { date: '2026-12-04', source: 'service' });
  assert.equal(receiptDateFromText('Fecha finalizado 31/02/2026'), undefined);
  assert.equal(receiptDateFromText('Fecha de impresión: 7/12/2026'), undefined);
  assert.deepEqual(receiptDateFromMetadata('D:20261204235000-06\'00\''), { date: '2026-12-04', source: 'metadata' });
  assert.deepEqual(receiptDateFromMetadata(null, '2026-12-04T23:50:00-06:00'), { date: '2026-12-04', source: 'metadata' });
  assert.equal(validReceiptDate({ date: '2026-02-29', source: 'service' }), false);
});

test('readiness follows the ZIP contents and treats reused fronts as reviewable', () => {
  const stations = [station(1), station(2)];
  const files = [
    file('front', 'Caja1 Frontal.jpg'), file('serial1', 'Caja1 Serie.jpg'), file('location1', 'Caja1 Ubicacion.jpg'),
    file('serial2', 'Caja2 Serie.jpg'), file('location2', 'Caja2 Ubicacion.jpg'),
    file('wire', 'Cableado.jpg'), file('receipt', 'Boleta.pdf'), file('report', 'Informe.pdf'), file('word', 'Informe.docx'),
  ];
  const lot = { stations, warnings: [], photoCounts: {} };
  assert.equal(organizeSavedLot({ ...lot, files: [file('pending', 'IMG_01.jpg')] }).status, 'not-ready');
  const retained = organizeSavedLot({ ...lot, files });
  assert.equal(retained.status, 'review');
  assert.deepEqual(retained.warnings, ['Vista frontal reutilizada en CAJA 2.']);
  const complete = [...files, file('front2', 'Caja2 Frontal.jpg')];
  assert.equal(organizeSavedLot({ ...lot, files: complete }).status, 'ready');
  assert.equal(organizeSavedLot({ ...lot, files: complete, photoCounts: { 1: 5 } }).status, 'review');
  assert.equal(organizeSavedLot({ ...lot, files: complete.filter(({ id }) => id !== 'receipt') }).status, 'review');
});

test('correcting a lot preserves photo positions and uses the saved fields in archive names', () => {
  const lot = {
    agencyCode: '', agencyName: 'PRUEBA', warnings: ['Revisa el código y nombre de la agencia; no fue posible obtenerlos completamente.'],
    receiptDate: { date: '2026-12-01', source: 'service' },
    stations: [{ ...station(1), serial: '', datamatrix: '' }, station(2), station(3)],
    files: [
      file('oldName', 'Caja2_IP_10.0.0.2 Frontal.jpg'),
      { ...file('ocr', 'IMG_2234.jpg'), observation: { match: { station: 1, size: .14 } } },
      { ...file('manual', 'IMG_0828.jpg'), assignment: { kind: 'photo', station: 1, role: 'ubicacion' } },
    ],
    photoCounts: { 1: 5 },
  };
  const corrected = editLotReceipt(lot, { kind: 'station', index: 1, fields: {
    label: ' Caja supervisión ', ip: ' 10.0.0.22 ', serial: '', datamatrix: '',
  } });
  const observed = preservePhotoAssignments(lot, corrected);
  assert.deepEqual([...observed.keys()], ['oldName']);
  const files = lot.files.map((file) => ({ ...file, observation: observed.get(file.id) ?? file.observation }));
  const activated = editLotReceipt(corrected, { kind: 'station', index: 0, fields: { ...lot.stations[0], serial: '123451' } });
  const updated = editLotReceipt(activated, { kind: 'agency', fields: { agencyCode: '007', agencyName: 'Agencia corregida' } });
  const { stations, stationIndices, plan } = organizeSavedLot({ ...updated, files });
  assert.deepEqual(stationIndices, [1, 2, 0]);
  assert.equal(plan.boxes[0].certificadora.file.id, 'oldName');
  assert.equal(plan.boxes[1].ubicacion.file.id, 'manual');
  assert.equal(plan.roles[1].length, 5);
  assert.deepEqual(updated.receiptDate, lot.receiptDate);
  assert(!updated.warnings.includes(lot.warnings[0]));
  assert.equal(agencyFolderName(updated.agencyCode, updated.agencyName), 'AGENCIA 007 AGENCIA CORREGIDA');
  assert.equal(photoOutputName(stations[0].label, stations[0].ip, 'certificadora', 'original.jpg'), 'CAJASUPERVISIÓN_IP_10.0.0.22 Fotografia Certificadora.jpg');
});

test('a renamed box retains existing photo evidence even if another filename now matches it', () => {
  const lot = {
    agencyCode: '007', agencyName: 'PRUEBA', warnings: [], stations: [station(1)], photoCounts: {},
    files: [
      file('unmatched', 'Caja2 Serie.jpg'),
      { ...file('serial', 'IMG_1.jpg'), observation: { match: { station: 0, size: .12, serialSize: .12 } } },
      { ...file('inventory', 'IMG_2.jpg'), observation: { match: { station: 0, size: .13, inventorySize: .13 } } },
    ],
  };
  const updated = editLotReceipt(lot, { kind: 'station', index: 0, fields: { ...lot.stations[0], label: 'CAJA 2' } });
  const observations = preservePhotoAssignments(lot, updated);
  const files = lot.files.map((file) => ({ ...file, observation: observations.get(file.id) ?? file.observation }));
  const { plan } = organizeSavedLot({ ...updated, files });
  assert.equal(plan.roles[0].length, 5);
  assert.equal(plan.boxes[0].serie.file.id, 'serial');
  assert.equal(plan.boxes[0].inventario.file.id, 'inventory');
  assert(plan.pending.some(({ id }) => id === 'unmatched'));
});

test('a mixed batch uses labels, folder names and document names without letting input order choose a box', () => {
  const stations = [station(1), station(2)];
  const sources = [
    file('unknown', 'IMG_0004.jpg'),
    file('context', 'IMG_0001.jpg'),
    file('report', 'AG10 Informe fimado.pdf'),
    file('cable', '8.jpg', 'ESTADO CABLEADO'),
    file('front', 'Caja1_IP_10.0.0.1 Fotografia Certificadora.jpg'),
    file('label', 'IMG_0002.jpg'),
    file('word', 'Informe de finalización.docx'),
    file('receipt', 'Boleta firmada.pdf'),
  ];
  const facts = {
    context: { match: { station: 1, size: 0.029 } },
    label: { match: { station: 1, size: 0.122 } },
  };
  const result = organizeLot(stations, sources, facts, {});
  assert.equal(result.boxes[1].serie.file.id, 'label');
  assert.equal(result.boxes[1].ubicacion.file.id, 'context');
  assert.equal(result.boxes[1].certificadora.file.id, 'front');
  assert.match(result.boxes[1].certificadora.note, /reutilizada/);
  assert.deepEqual(result.cable.map(({ file }) => file.id), ['cable']);
  assert.deepEqual(Object.keys(result.documents).sort(), ['boleta', 'informe', 'word']);
  assert.deepEqual(result.pending.map(({ id }) => id), ['unknown']);
  assert(result.warnings.some((warning) => warning.startsWith('CAJA 1. Falta')));
  assert.equal(matchPhotoIdentifiers(stations, [{ text: 'GTC-CAJA-22', size: .10 }]), undefined);
  assert.equal(matchPhotoIdentifiers(stations, [{ text: 'GTC-CAJA-2', size: .10 }, { text: '123451', size: .03 }]), undefined);
});

test('pending files see vacant destinations and assignments can retain their own slot', () => {
  const sources = [file('label', 'IMG_0100.jpg'), file('pending', 'IMG_0101.jpg'), file('receipt', 'Boleta firmada.pdf')];
  const serial = { kind: 'photo', station: 0, role: 'serie' };
  const location = { kind: 'photo', station: 0, role: 'ubicacion' };
  const stations = [station(1), station(2)];
  const facts = { label: { match: { station: 0, size: .14 } } };
  const initial = organizeLot(stations, sources, facts, {});
  assert.equal(lotDestinationIsAvailable(initial, serial, 'pending'), false);
  assert.equal(lotDestinationIsAvailable(initial, serial, 'label'), true);
  assert.equal(lotDestinationIsAvailable(initial, location, 'pending'), true);
  assert.equal(lotDestinationIsAvailable(initial, { kind: 'boleta' }, 'pending'), false);

  const updated = organizeLot(stations, sources, facts, { pending: location });
  assert.equal(lotDestinationIsAvailable(updated, location, 'label'), false);
});

test('a manual multiple assignment uses the front only in the selected boxes', () => {
  const sources = [file('front', 'IMG_0100.jpg')];
  const stations = [station(1), station(2), station(3)];
  const result = organizeLot(stations, sources, { front: { front: true } }, {
    front: { kind: 'frontalMultiple', stations: [0, 2] },
  });
  assert.equal(result.boxes[0].certificadora.file.id, 'front');
  assert.deepEqual(result.boxes[1], {});
  assert.equal(result.boxes[2].certificadora.file.id, 'front');
  assert.deepEqual(Object.keys(result.boxes[2]), ['certificadora']);
  assert(result.warnings.includes('Vista frontal reutilizada en CAJA 3.'));
});

test('wiring by exclusion uses analyzed photos without equipment or document evidence', () => {
  const files = [file('lead', 'Frontal.jpg'), file('wire', 'IMG_01.jpg'), file('wire2', 'IMG_02.jpg'),
    file('tag', 'IMG_03.jpg'), file('scan', 'IMG_04.jpg'), file('unread', 'IMG_05.jpg'), file('pdf', 'Adjunto.pdf')];
  const facts = {
    lead: {}, wire: { capturedAt: 123 }, wire2: { cable: true },
    tag: { warning: 'Etiqueta sin coincidencia clara en la boleta.' },
    scan: { match: { station: 0, size: .06 } }, pdf: {},
  };
  const lot = organizeLot([station(1)], files, facts, {});
  assert.deepEqual(lot.cable.map(({ file, note }) => [file.id, note]), [
    ['wire', 'Clasificada por descarte'], ['wire2', 'Detectada por el contenido de la foto'],
  ]);
  assert.deepEqual(lot.pending.map(({ id }) => id), ['lead', 'tag', 'scan', 'unread', 'pdf']);
  const corrected = organizeLot([station(1)], files, facts, { wire: { kind: 'photo', station: 0, role: 'certificadora' } });
  assert.equal(corrected.boxes[0].certificadora.file.id, 'wire');
  assert.equal(corrected.cable.length, 1);
});

test('a new frontal can replace a reused copy and keep the original in its box', () => {
  const stations = [station(1), station(2), station(3)];
  const files = [file('old', 'Caja1 Frontal.jpg'), file('new', 'IMG_99.jpg')];
  const facts = { new: {} };
  const front = (station) => ({ kind: 'photo', station, role: 'certificadora' });
  for (const assignments of [{}, { old: { kind: 'frontalMultiple', stations: [0, 1, 2] } }]) {
    const initial = organizeLot(stations, files, facts, assignments);
    assert.equal(lotDestinationIsAvailable(initial, front(0), 'new'), false);
    assert.equal(lotDestinationIsAvailable(initial, front(1), 'new'), true);
    const updated = organizeLot(stations, files, facts, { ...assignments, new: front(1) });
    assert.deepEqual(updated.boxes.map((box) => box.certificadora.file.id), ['old', 'new', 'old']);
    assert(updated.warnings.includes('Vista frontal reutilizada en CAJA 3.'));
  }
});

test('the latest multiple assignment replaces prior copies in all selected boxes', () => {
  const stations = [station(1), station(2), station(3), station(4)];
  const files = [file('old', 'IMG_01.jpg'), file('new', 'IMG_02.jpg')];
  const lot = organizeLot(stations, files, {}, {
    old: { kind: 'frontalMultiple', stations: [0, 1, 2, 3], order: 21 },
    new: { kind: 'frontalMultiple', stations: [1, 2, 3], order: 22 },
  });
  assert.deepEqual(lot.boxes.map((box) => box.certificadora.file.id), ['old', 'new', 'new', 'new']);
  assert(lot.warnings.includes('Vista frontal reutilizada en CAJA 3, CAJA 4.'));
});

test('a frontal with a partial logo and panel text uses the closest photo regardless of upload order', () => {
  assert.equal(looksLikeCertifierFront('OLIVEKKI\nEJECT'), true);
  assert.equal(looksLikeCertifierFront('OLIVEKKI'), false);
  const stations = [station(1), station(2), station(3)];
  const files = ['farther', 'label', 'closer'].map((id) => file(id, `${id}.jpg`));
  const facts = {
    label: { match: { station: 2, size: .12 }, capturedAt: 1200_000 },
    farther: { front: true, capturedAt: 1800_000 }, closer: { front: true, capturedAt: 1190_000 },
  };
  const lot = organizeLot(stations, files, facts, {});
  assert.deepEqual(lot.boxes.map((box) => box.certificadora.file.id), ['farther', 'farther', 'closer']);
  assert(lot.warnings.includes('Vista frontal reutilizada en CAJA 1, CAJA 2.'));
  assert.equal(lot.cable.length, 0);
});

test('four lots can hold 150 MB each with a 4 MB photo limit and a 10 MB document limit', () => {
  assert.equal(LOT_LIMIT, 4);
  assert.equal(LOT_MAX_BYTES, 150 * MIB);
  assert.equal(lotFileError('entrada', 'Serie.HEIC', 4 * MIB), null);
  assert.match(lotFileError('entrada', 'Serie.HEIC', 4 * MIB + 1), /4 MB/);
  assert.equal(lotFileError('entrada', 'Boleta.pdf', 10 * MIB), null);
  assert.match(lotFileError('entrada', 'Boleta.pdf', 10 * MIB + 1), /10 MB/);
  assert.equal(lotFileFormatError('boleta', 'Boleta.pdf'), null);
});

test('separate close-ups select five photos and pair detail and location for each identifier', () => {
  const stations = [station(1), station(2)];
  const files = ['front', 'serial', 'serial-location', 'inventory', 'inventory-location', 'combined'].map((id) => file(id, `${id}.jpg`));
  const evidence = (text, size) => ({ text, size });
  const observe = (...reads) => ({ match: matchPhotoIdentifiers(stations, reads) });
  const observations = {
    front: { destination: { kind: 'photo', station: 0, role: 'certificadora' } },
    serial: observe(evidence('123451', .18)),
    'serial-location': observe(evidence('123451', .05)),
    inventory: observe(evidence('GTC-CAJA-1', .14)),
    'inventory-location': observe(evidence('GTC-CAJA-1', .04)),
    combined: observe(evidence('123452', .14), evidence('GTC-CAJA-2', .13)),
  };
  const lot = organizeLot(stations, files, observations, {});
  assert.deepEqual(lot.roles.map(({ length }) => length), [5, 3]);
  assert.deepEqual(Object.fromEntries(Object.entries(lot.boxes[0]).map(([role, entry]) => [role, entry.file.id])), {
    certificadora: 'front', serie: 'serial', ubicacion: 'serial-location', inventario: 'inventory', ubicacionInventario: 'inventory-location',
  });
  assert.equal(lot.boxes[1].serie.file.id, 'combined');
  const manual = organizeLot(stations, files, observations, {}, { 0: 3, 1: 5 });
  assert.deepEqual(manual.roles.map(({ length }) => length), [3, 5]);
  assert.equal(lotDestinationIsAvailable(manual, { kind: 'photo', station: 0, role: 'inventario' }, 'inventory'), false);
  const assigned = organizeLot(stations, files, observations, { combined: { kind: 'photo', station: 1, role: 'inventario' } }, { 1: 5 });
  assert.equal(assigned.boxes[1].inventario.file.id, 'combined');
});

test('numbered files from the manual organizer activate and retain the inventory positions', () => {
  const detail = file('detail', 'Caja1_IP_10.0.0.1 Fotografia No. Serie y Código DATAMATRIX 2.jpg');
  const location = file('location', 'Caja1_IP_10.0.0.1 Fotografia Ubicación No. Serie y Código DATAMATRIX 2.jpg');
  const result = organizeLot([station(1)], [detail, location], {}, {});
  assert.equal(result.roles[0].length, 5);
  assert.equal(result.boxes[0].inventario.file.id, detail.id);
  assert.equal(result.boxes[0].ubicacionInventario.file.id, location.id);
});

test('screens stay out of ZIP sources and can be recovered manually', () => {
  const files = [file('a','Screenshot_20261222.png'), file('b','Captura de pantalla 1.png'), file('c','IMG.jpg')];
  const facts = { c: { version: 5, destination: { kind: 'pantalla' } } };
  const plan = organizeLot([], files, facts, {});
  assert.equal(plan.screens.length, 3);
  assert.equal(plan.pending.length + plan.cable.length + Object.keys(plan.documents).length, 0);
  const recovered = organizeLot([], files, facts, { c: { kind: 'cableado' } });
  assert.equal(recovered.screens.length, 2);
  assert.equal(recovered.cable[0].file.id, 'c');
  const old = { ...files[2], observation: { version: 4 } };
  assert(lotFileNeedsAnalysis(old));
  assert(!lotFileNeedsAnalysis({ ...old, assignment: { kind: 'cableado' } }));
  assert(!lotFileNeedsAnalysis({ ...old, observation: { version: 5 } }));
});
