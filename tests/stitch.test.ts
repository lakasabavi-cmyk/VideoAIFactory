import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  resolveFfmpegBins,
  probeVideo,
  measureJoinOverlap,
  stitchSegments,
  extractFramePng,
} from '../electron/main/ffmpeg'

const bins = resolveFfmpegBins()
let dir: string
let prevVideo: string
let nextVideo: string

function ff(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bins.ffmpeg, args, { maxBuffer: 16 * 1024 * 1024 }, (err) => (err ? reject(err) : resolve()))
  })
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vaf-stitch-'))
  prevVideo = join(dir, 'prev.mp4')
  // prev: 48 frame testsrc2
  await ff(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=176x312:rate=24',
    '-vf', 'trim=end_frame=48,setpts=N/24/TB', '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', prevVideo])
  // next: 3 frame cuối của prev (45,46,47) + 45 frame mới (testsrc2 từ frame 48)
  const head = join(dir, 'head.mp4')
  const tail = join(dir, 'tail.mp4')
  await ff(['-y', '-v', 'error', '-i', prevVideo, '-vf', "trim=start_frame=45:end_frame=48,setpts=N/24/TB", '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', head])
  await ff(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=176x312:rate=24',
    '-vf', 'trim=start_frame=48:end_frame=93,setpts=N/24/TB', '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', tail])
  nextVideo = join(dir, 'next.mp4')
  await ff(['-y', '-v', 'error', '-i', head, '-i', tail, '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', nextVideo])
})

after(async () => {
  await rm(dir, { recursive: true, force: true })
})

test('stitch: measureJoinOverlap nhận ra 3 frame trùng tại khớp nối', async () => {
  const overlap = await measureJoinOverlap(bins, { video: prevVideo, framesUsed: 48 }, { video: nextVideo })
  assert.equal(overlap?.overlap, 3)
})

test('stitch: ghép frame-accurate đúng tổng frame', async () => {
  const out = join(dir, 'master.mp4')
  await stitchSegments(bins, [
    { video: prevVideo, startFrame: 0, frameCount: 48, hasAudio: false },
    { video: nextVideo, startFrame: 3, frameCount: 45, hasAudio: false },
  ], out, { keepAudio: false, targetFrames: 93 })
  const probe = await probeVideo(bins, out)
  assert.equal(probe.frames, 93)
  assert.equal(probe.hasAudio, false)
})

test('stitch: ghép có thoại giữ audio và đúng tổng frame', async () => {
  const withAudio = join(dir, 'audio.mp4')
  await ff(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=176x312:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-filter_complex', '[0:v]trim=end_frame=48,setpts=N/24/TB[v];[1:a]atrim=end=2[a]',
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', withAudio])
  const out = join(dir, 'master-audio.mp4')
  await stitchSegments(bins, [
    { video: withAudio, startFrame: 0, frameCount: 48, hasAudio: true },
    { video: prevVideo, startFrame: 0, frameCount: 48, hasAudio: false },
  ], out, { keepAudio: true, targetFrames: 96 })
  const probe = await probeVideo(bins, out)
  assert.equal(probe.frames, 96)
  assert.equal(probe.hasAudio, true)
})

test('stitch: trích frame N-3 cho CONTINUE đúng frame', async () => {
  const png = join(dir, 'f45.png')
  await extractFramePng(bins, prevVideo, 45, png)
  const probe = await probeVideo(bins, prevVideo)
  assert.equal(probe.frames, 48)
  // frame 45 của prev phải trùng với frame 0 của next (đã dựng như vậy)
  const { frameSimilarity } = await import('../electron/main/ffmpeg')
  const sim = await frameSimilarity(bins, { video: prevVideo, frame: 45 }, { video: nextVideo, frame: 0 })
  assert.ok(sim >= 0.9, `similarity=${sim}`)
})
