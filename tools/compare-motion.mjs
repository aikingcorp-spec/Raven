import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [first, second, dir] = process.argv.slice(2);
if (!dir) throw Error('Usage: node tools/compare-motion.mjs A.mp4 B.mp4 NEW_DIRECTORY');
const paths = [resolve(first), resolve(second)];
if (randomInt(2)) paths.reverse();

function inspect(path) {
  const [stream] = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=width,height,avg_frame_rate,nb_frames,duration', '-of', 'json', path,
  ])).streams;
  if (!stream || stream.width * 9 !== stream.height * 16 || !(stream.nb_frames > 1))
    throw Error('Expected 16:9 video with known frame count');
  const checksums = execFileSync('ffmpeg', [
    '-v', 'error', '-i', path, '-map', '0:v:0', '-vsync', '0',
    '-vf', 'scale=320:180', '-f', 'framemd5', '-',
  ], { encoding:'utf8' }).split('\n').filter(line => /^\d/.test(line)).map(line => line.split(',').at(-1));
  if (checksums.length !== Number(stream.nb_frames)) throw Error('Incomplete decode');
  return { stream, distinctThumbnails: new Set(checksums).size };
}

const results = paths.map(inspect);
if (JSON.stringify(results[0].stream) !== JSON.stringify(results[1].stream))
  throw Error('Dimensions, duration, frame count and rate must match');
mkdirSync(dir);
execFileSync('ffmpeg', [
  '-v', 'error', '-i', paths[0], '-i', paths[1], '-filter_complex',
  '[0:v]scale=960:540,setsar=1,setpts=PTS-STARTPTS[a];[1:v]scale=960:540,setsar=1,setpts=PTS-STARTPTS[b];[a][b]hstack=inputs=2[out]',
  '-map', '[out]', '-an', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart', join(dir,'pair.mp4'),
]);
writeFileSync(join(dir,'key.json'), JSON.stringify(paths.map((path,i)=>({path,...results[i]})),null,2));
