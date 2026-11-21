import { readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

const PATCH = 48;
const MAX_PIXELS = 12_000_000;
let weights;

function measurements(image) {
  const columns = Array.from({ length: 6 }, () => []);
  const gray = new Uint8Array(PATCH * PATCH);
  for (let j = 0; j < 5; j++) {
    for (let i = 0; i < 5; i++) {
      const top = Math.floor((image.height - PATCH) * j / 4);
      const left = Math.floor((image.width - PATCH) * i / 4);
      for (let y = 0; y < PATCH; y++) {
        for (let x = 0; x < PATCH; x++) {
          const k = 4 * ((top + y) * image.width + left + x);
          gray[y * PATCH + x] = Math.round(.299 * image.data[k] + .587 * image.data[k + 1] + .114 * image.data[k + 2]);
        }
      }
      let sum = 0, sumSq = 0, gx = 0, gy = 0, lap = 0, lapSq = 0;
      for (let y = 1; y < PATCH - 1; y++) {
        for (let x = 1; x < PATCH - 1; x++) {
          const k = y * PATCH + x;
          const c = gray[k];
          const l = gray[k - 1] + gray[k + 1] + gray[k - PATCH] + gray[k + PATCH] - 4 * c;
          sum += c; sumSq += c * c;
          gx += Math.abs(gray[k + 1] - c); gy += Math.abs(gray[k + PATCH] - c);
          lap += Math.abs(l); lapSq += l * l;
        }
      }
      const n = (PATCH - 2) ** 2;
      const grad = (gx + gy) / n;
      const features = [Math.log1p(lap/n), Math.log1p(grad), Math.log1p(Math.sqrt(lapSq/n)),
        Math.log1p(Math.sqrt(Math.max(0, sumSq/n - (sum/n)**2))), lap/n/(1+grad), Math.abs(gx-gy)/n/(1+grad)];
      features.forEach((value, k) => columns[k].push(value));
    }
  }
  columns.forEach(col => col.sort((a,b) => a-b));
  return [6,12,18,23].flatMap(index => columns.map(col => col[index]));
}

function dot(a, b) { return a.reduce((s, value, i) => s + value * b[i], 0); }

export function inspectPhoto(bytes, mime) {
  let image;
  try {
    if (mime === 'image/png') {
      if (bytes.length < 24 || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > MAX_PIXELS) return {valid:false,quality:null};
      image = PNG.sync.read(bytes);
    } else if (mime === 'image/jpeg') {
      image = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 12, maxMemoryUsageInMB: 128 });
    } else return {valid:false,quality:null};
  } catch { return {valid:false,quality:null}; }
  if (Math.min(image.width, image.height) < PATCH) return {valid:true,quality:null};
  weights ??= JSON.parse(readFileSync(new URL('./weights.json', import.meta.url), 'utf8'));
  const f = measurements(image).map((v,i) => (v - weights.mean[i]) / weights.scale[i]);
  const [matrix, bias, out, offset] = weights.weights;
  const hidden = bias.map((b, j) => Math.tanh(b + f.reduce((s,v,i) => s + v * matrix[i][j], 0)));
  const score = 1 / (1 + Math.exp(-(dot(hidden, out) + offset[0])));
  return { valid:true, quality:{model: weights.name, score: Number(score.toFixed(4)), label: score >= .75 ? 'blurry' : score <= .25 ? 'clear' : 'uncertain'} };
}

export function assessPhoto(bytes, mime) { return inspectPhoto(bytes, mime).quality; }
