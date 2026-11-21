import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { assessPhoto } from '../vision/assess.mjs';

test('corrupt files and tiny pictures cannot yield a usable quality judgement', () => {
  assert.equal(assessPhoto(Buffer.from('text'), 'image/jpeg'), null);
  assert.equal(assessPhoto(PNG.sync.write(new PNG({ width: 2, height: 2 })), 'image/png'), null);
});

test('the shipped neural classifier produces a bounded, identifiable advisory result', () => {
  const pic = new PNG({ width: 128, height: 128 });
  for (let i = 0; i < pic.data.length; i += 4) {
    const pixel = i / 4;
    const tone = ((Math.floor(pixel / 128 / 4) + Math.floor(pixel % 128 / 4)) % 2) * 188 + 30;
    pic.data.set([tone, tone, tone, 255], i);
  }
  const result = assessPhoto(PNG.sync.write(pic), 'image/png');
  assert.ok(['clear', 'uncertain', 'blurry'].includes(result.label));
  assert.ok(Number.isFinite(result.score) && result.score >= 0 && result.score <= 1);
  assert.equal(result.model, 'evidence-focus-mlp-v1');
});
