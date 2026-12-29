import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const cases = [
  ['many-cuts','e242b3884ec5ee774078f2226b617ef4ca29da7844904006fca30514f6843854',
    168, [6,12,18,24,30,36,42,48,54,60,66,72]],
  ['d3-adapter','0693b24a6fad50609f05c4b5ea103a4e533113703725e64d9244435a1b0dbdcc',120,[]],
];
for (const [name, hash, count, expected] of cases) {
  const file = join(process.argv[2], name + '.mp4');
  if (createHash('sha256').update(readFileSync(file)).digest('hex') !== hash)
    throw Error('Wrong video: ' + name);
  const start = performance.now();
  const timeline = JSON.parse(execFileSync(process.env.RAVEN || 'raven', ['analyze', file]));
  console.log(JSON.stringify({name, elapsedMs: Math.round(performance.now() - start), ...timeline}));
  assert.equal(timeline.frames, count);
  assert.equal(timeline.fps, 30);
  assert.deepEqual(timeline.graphic_change_candidates, expected);
  assert.deepEqual(timeline.cut_candidates, []);
  assert.deepEqual(timeline.wipes, []);
}
