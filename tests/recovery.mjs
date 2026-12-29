import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const cases = [
  ['many-cuts','e242b3884ec5ee774078f2226b617ef4ca29da7844904006fca30514f6843854',
    168, [6,12,18,24,30,36,42,48,54,60,66,72]],
  ['d3-adapter','0693b24a6fad50609f05c4b5ea103a4e533113703725e64d9244435a1b0dbdcc',120,[]],
];
const dir = mkdtempSync(join(tmpdir(),'rav-'));
try {
  for (const [name,hash,count,expected] of cases) {
    const file = join(process.argv[2], name+'.mp4');
    if (createHash('sha256').update(readFileSync(file)).digest('hex') !== hash)
      throw Error('Wrong video: '+name);
    const out = join(dir, name+'.json');
    const start = performance.now();
    execFileSync('build/rav',['analyze',file,out]);
    const elapsedMs = Math.round(performance.now()-start);
    const timeline = JSON.parse(readFileSync(out));
    const pending = new Set(expected);
    const extra = [];
    for (const frame of timeline.graphic_change_candidates) {
      const match = [...pending].find(f => f === frame);
      if (match === undefined) extra.push(frame);
      else pending.delete(match);
    }
    console.log(JSON.stringify({name,elapsedMs,hits:expected.length-pending.size,
      missed:[...pending],extra,cuts:timeline.cut_candidates,wipes:timeline.wipes.length}));
    if (timeline.frames!==count || timeline.fps!==30 || pending.size || extra.length ||
        timeline.cut_candidates.length || timeline.wipes.length) process.exitCode=1;
  }
} finally {
  rmSync(dir,{recursive:true,force:true});
}
