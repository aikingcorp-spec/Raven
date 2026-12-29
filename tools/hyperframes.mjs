import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

function run(file, output) {
  const job = JSON.parse(readFileSync(file, 'utf8'));
  if (job.version !== 1 || job.backend !== 'hyperframes' ||
      !['draft', 'delivery'].includes(job.quality) ||
      !Number.isInteger(job.workers) || job.workers < 1 || job.workers > 8 ||
      typeof job.project !== 'string' || !job.project) throw Error('Invalid HyperFrames job');
  const project = resolve(dirname(file), job.project);
  if (!existsSync(join(project, 'index.html'))) throw Error('Missing project index.html');
  if (!output.endsWith('.mp4') || existsSync(output)) throw Error('Expected a new .mp4 path');
  const temp = mkdtempSync(join(dirname(resolve(output)), '.raven-'));
  try {
    const start = performance.now();
    const video = join(temp, 'render.mp4');
    execFileSync('hyperframes', ['render', project, '--quality', job.quality,
      '--workers', String(job.workers), '-o', video], {stdio:['ignore', 2, 2]});
    const elapsedMs = Math.round(performance.now() - start);
    const probe = execFileSync('ffprobe', ['-v','error','-select_streams','v:0',
      '-show_entries','stream=width,height,nb_frames,duration','-of','json',video]);
    const [stream] = JSON.parse(probe).streams;
    if (!(stream?.nb_frames > 0 && stream.duration > 0)) throw Error('Empty render');
    linkSync(video, output);
    console.log(JSON.stringify({version:1, backend:job.backend, output, elapsedMs, stream}));
  } finally {
    rmSync(temp, {recursive:true, force:true});
  }
}

try {
  if (process.argv.length !== 4) throw Error('Usage: node tools/hyperframes.mjs JOB.json OUTPUT.mp4');
  run(process.argv[2], process.argv[3]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
