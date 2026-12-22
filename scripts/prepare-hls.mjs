#!/usr/bin/env node
/**
 * Offline FFmpeg HLS Multi-Rendition Preprocessor (run on administrator PC, NOT on the 1 GB Oracle VPS).
 *
 * Usage:
 *   node scripts/prepare-hls.mjs <input-video.mp4> [output-dir]
 *
 * Generates real encoded HLS renditions (240p, 360p, 480p, 720p, 1080p) based on source height,
 * plus a master.m3u8 adaptive bitrate playlist for use with hls.js or native HLS players.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

const RENDITIONS = [
  { name: '240p', width: 426, height: 240, videoBitrate: '350k', maxrate: '400k', bufsize: '700k', audioBitrate: '64k', bandwidth: 450_000 },
  { name: '360p', width: 640, height: 360, videoBitrate: '650k', maxrate: '750k', bufsize: '1300k', audioBitrate: '64k', bandwidth: 800_000 },
  { name: '480p', width: 854, height: 480, videoBitrate: '1100k', maxrate: '1250k', bufsize: '2200k', audioBitrate: '96k', bandwidth: 1_300_000 },
  { name: '720p', width: 1280, height: 720, videoBitrate: '2200k', maxrate: '2500k', bufsize: '4400k', audioBitrate: '128k', bandwidth: 2_600_000 },
  { name: '1080p', width: 1920, height: 1080, videoBitrate: '4200k', maxrate: '4800k', bufsize: '8400k', audioBitrate: '128k', bandwidth: 4_800_000 }
];

const inputArg = process.argv[2];
if (!inputArg) {
  console.error('Usage: node scripts/prepare-hls.mjs <input-video.mp4> [output-dir]');
  process.exit(1);
}

const inputPath = resolve(inputArg);
if (!existsSync(inputPath)) {
  console.error(`Input file not found: ${inputPath}`);
  process.exit(1);
}

const outDir = resolve(process.argv[3] || join(process.cwd(), 'hls-output', basename(inputPath, extname(inputPath))));
mkdirSync(outDir, { recursive: true });

// Check ffprobe & ffmpeg
const ffCheck = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
if (ffCheck.status !== 0) {
  console.error('ffmpeg not found in PATH. Install FFmpeg on your local computer before running this script.');
  process.exit(1);
}

const probe = spawnSync(
  'ffprobe',
  ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height', '-of', 'csv=p=0', inputPath],
  { encoding: 'utf8' }
);
const sourceHeight = Number((probe.stdout || '').trim()) || 720;
const targets = RENDITIONS.filter(r => r.height <= Math.max(240, sourceHeight));

console.log(`Source height: ${sourceHeight}p -> generating ${targets.map(t => t.name).join(', ')}`);

const playlistLines = ['#EXTM3U', '#EXT-X-VERSION:3'];

for (const r of targets) {
  const rDir = join(outDir, r.name);
  mkdirSync(rDir, { recursive: true });
  const args = [
    '-y',
    '-i', inputPath,
    '-vf', `scale=w=${r.width}:h=${r.height}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-profile:v', 'main',
    '-crf', '23',
    '-maxrate', r.maxrate,
    '-bufsize', r.bufsize,
    '-g', '48',
    '-keyint_min', '48',
    '-sc_threshold', '0',
    '-c:a', 'aac',
    '-ar', '48000',
    '-b:a', r.audioBitrate,
    '-hls_time', '6',
    '-hls_playlist_type', 'vod',
    '-hls_segment_filename', join(rDir, 'seg_%03d.ts'),
    join(rDir, 'index.m3u8')
  ];
  console.log(`Encoding ${r.name}...`);
  const res = spawnSync('ffmpeg', args, { stdio: 'inherit' });
  if (res.status !== 0) {
    console.error(`Failed encoding ${r.name}`);
    process.exit(res.status || 1);
  }
  playlistLines.push(
    `#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},RESOLUTION=${r.width}x${r.height}`,
    `${r.name}/index.m3u8`
  );
}

writeFileSync(join(outDir, 'master.m3u8'), playlistLines.join('\n') + '\n', 'utf8');
console.log(`\nDone! Adaptive HLS output written to: ${outDir}`);
console.log(`Master playlist: ${join(outDir, 'master.m3u8')}`);
