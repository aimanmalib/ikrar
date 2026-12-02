// Light renderer for video/index.html when Hyperframes is too slow on a busy host: seeks the paused GSAP timeline
// frame by frame in Chromium, shows only the clips live at that time (data-start/data-duration, as Hyperframes does),
// and mixes the narration clips at their data-start with ffmpeg. Output: video/out/mentah.mp4 for `pakej video akhir`.
// Run from the repo root: node video/rakam.mjs [fps]
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fps = Number(process.argv[2] ?? 15);
// --frames <dir>: write the frames and encode.sh there and stop; the encode then runs under `berat` (memory-capped).
const fi = process.argv.indexOf('--frames');
const framesOnly = fi > 0 ? process.argv[fi + 1] : undefined;
const vd = new URL('.', import.meta.url).pathname;
const frames = framesOnly ?? mkdtempSync(join(tmpdir(), 'ikrar-frames-'));
mkdirSync(frames, { recursive: true });
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto('file://' + vd + 'index.html');
await p.evaluate(() => document.fonts.ready);
await p.waitForTimeout(1500);
const info = await p.evaluate(() => {
  const root = document.getElementById('root');
  const audio = [...document.querySelectorAll('audio.clip')].map((a) => ({ src: a.getAttribute('src'), start: +a.dataset.start }));
  return { duration: +root.dataset.duration, audio };
});
const n = Math.round(info.duration * fps);
for (let i = 0; i < n; i++) {
  const t = i / fps;
  await p.evaluate((t) => {
    for (const c of document.querySelectorAll('.clip:not(audio)')) {
      const s = +c.dataset.start, d = +c.dataset.duration;
      c.style.visibility = t >= s && t < s + d ? 'visible' : 'hidden';
    }
    window.__timelines.main.seek(t, false);
  }, t);
  await p.screenshot({ path: join(frames, String(i).padStart(5, '0') + '.jpg'), type: 'jpeg', quality: 92 });
}
await b.close();
if (framesOnly) {
  const q = (x) => `'${x}'`;
  const inputsSh = info.audio.map((a) => `-i ${q(join(vd, a.src))}`).join(' ');
  const mixSh = info.audio.map((a, i) => `[${i + 1}:a]adelay=${Math.round(a.start * 1000)}:all=1[a${i}]`).join(';')
    + ';' + info.audio.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${info.audio.length}:normalize=0,apad[aout]`;
  writeFileSync(join(frames, 'encode.sh'), `#!/bin/sh\nset -e\nffmpeg -v error -y -threads 2 -framerate ${fps} -i ${q(join(frames, '%05d.jpg'))} ${inputsSh} -filter_complex ${q(mixSh)} -map 0:v -map '[aout]' -r 30 -c:v libx264 -preset veryfast -pix_fmt yuv420p -crf 20 -c:a aac -b:a 160k -t ${info.duration} "$KELUAR/mentah.mp4"\n`);
  console.log(`${n} frames and encode.sh in ${frames}`);
  process.exit(0);
}
mkdirSync(join(vd, 'out'), { recursive: true });
const inputs = info.audio.flatMap((a) => ['-i', join(vd, a.src)]);
const mix = info.audio.map((a, i) => `[${i + 1}:a]adelay=${Math.round(a.start * 1000)}:all=1[a${i}]`).join(';')
  + ';' + info.audio.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${info.audio.length}:normalize=0,apad[aout]`;
execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(fps), '-i', join(frames, '%05d.jpg'), ...inputs,
  '-filter_complex', mix, '-map', '0:v', '-map', '[aout]', '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20',
  '-c:a', 'aac', '-b:a', '160k', '-t', String(info.duration), join(vd, 'out/mentah.mp4')], { stdio: 'inherit' });
rmSync(frames, { recursive: true, force: true });
console.log(`rendered ${n} frames at ${fps} fps, ${info.audio.length} voice clips → video/out/mentah.mp4`);
