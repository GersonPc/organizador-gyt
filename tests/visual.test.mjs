import test from 'node:test';
import assert from 'node:assert/strict';
import { hasCablePath, hasDisplay, SIDE, screenText } from '../app/lot-visual.ts';

test('cables on light or dark walls, straight seams and empty backgrounds', () => {
  for (const background of [20, 210]) {
    const data = new Uint8ClampedArray(SIDE*SIDE*4).fill(background);
    assert(!hasCablePath(data));
    for (let y=0; y<SIDE; y++) {
      const start = (y*SIDE+30)*4;
      data.fill(255-background, start, start+12);
    }
    assert(!hasCablePath(data));
    for (let y=0; y<140; y++) {
      const start = (y*SIDE+70+Math.floor(y*y/250))*4;
      data.fill(255-background, start, start+16);
    }
    assert(hasCablePath(data));
  }
});

test('monitor with a dark frame needs text evidence', () => {
  const data = new Uint8ClampedArray(SIDE*SIDE*4);
  for (let y=50; y<200; y++) data.fill(220,(y*SIDE+20)*4,(y*SIDE+230)*4);
  assert(hasDisplay(data, 24));
  assert(!hasDisplay(data, 0));
  assert(screenText('ACTIVAR WINDOWS'));
  assert(!screenText('CABLEADO CAT6'));
});
