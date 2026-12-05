// ffmpeg/ffprobe helpers: mọi cắt/ghép tính theo frame ở 24fps.
// - Trích frame đúng chỉ số bằng select eq(n\,X).
// - Ghép frame-accurate bằng trim=start_frame/end_frame + concat filter.
// - So khớp tương đồng frame bằng gray 64x64 (mean abs diff) cho khử trùng.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export interface FfmpegBins {
  ffmpeg: string
  ffprobe: string
}

export function ffmpegUsable(bins: FfmpegBins): boolean {
  if (bins.ffmpeg.includes('/') || bins.ffmpeg.includes('\\')) return fs.existsSync(bins.ffmpeg)
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  return (process.env.PATH ?? '').split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, exe)))
}

/**
 * Tự tải ffmpeg về thư mục dữ liệu app khi máy không có sẵn (Windows).
 * Nguồn: bản essentials của gyan.dev. Giải nén bằng PowerShell có sẵn.
 */
export async function downloadFfmpeg(userDataDir: string, onLog?: (m: string) => void): Promise<FfmpegBins> {
  const dir = path.join(userDataDir, 'ffmpeg')
  const exe = path.join(dir, 'ffmpeg.exe')
  const probe = path.join(dir, 'ffprobe.exe')
  if (fs.existsSync(exe)) return { ffmpeg: exe, ffprobe: probe }
  fs.mkdirSync(dir, { recursive: true })
  const zip = path.join(dir, 'ffmpeg.zip')
  onLog?.('Không tìm thấy ffmpeg trên máy, đang tải bản kèm theo (khoảng 30MB)…')
  const res = await fetch('https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip')
  if (!res.ok) throw new Error(`Tải ffmpeg lỗi HTTP ${res.status}`)
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()))
  await new Promise<void>((resolve, reject) => {
    execFile(
      'powershell',
      ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dir}' -Force`],
      { timeout: 180_000, windowsHide: true },
      (err) => (err ? reject(err) : resolve()),
    )
  })
  // zip chứa thư mục ffmpeg-<version>-essentials_build/bin/*.exe
  const find = (name: string): string | undefined => {
    const stack = [dir]
    while (stack.length) {
      const d = stack.pop()!
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name)
        if (e.isDirectory()) stack.push(full)
        else if (e.name.toLowerCase() === name) return full
      }
    }
    return undefined
  }
  const foundExe = find('ffmpeg.exe')
  const foundProbe = find('ffprobe.exe')
  if (!foundExe) throw new Error('Tải ffmpeg xong nhưng không thấy ffmpeg.exe trong gói')
  fs.copyFileSync(foundExe, exe)
  if (foundProbe) fs.copyFileSync(foundProbe, probe)
  onLog?.('Đã tải ffmpeg xong, dùng bản kèm theo.')
  return { ffmpeg: exe, ffprobe: probe }
}

export function resolveFfmpegBins(ffmpegPath?: string): FfmpegBins {
  const ff = (ffmpegPath ?? '').trim()
  const probeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
  // Chỉ tôn trọng đường dẫn tùy chỉnh khi nó là đường dẫn thật còn tồn tại.
  // Tên trần ("ffmpeg") hoặc đường dẫn đã chết (file bị xóa/đổi máy) thì rơi
  // xuống tự tìm: PATH trước, bản đóng gói ffmpeg-static sau — tránh cảnh
  // settings cũ giữ một giá trị chết làm app báo ENOENT mãi.
  if (ff && (ff.includes('/') || ff.includes('\\')) && fs.existsSync(ff)) {
    return { ffmpeg: ff, ffprobe: path.join(path.dirname(ff), probeName) }
  }
  // ffmpeg của máy (PATH) trước, bản đóng gói cùng app (ffmpeg-static) dự phòng.
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const inPath = (process.env.PATH ?? '').split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, exe)))
  if (inPath) return { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
  const here = typeof __dirname === 'string' ? __dirname : process.cwd()
  try {
    // ffmpeg-static tự trả đường dẫn binary của nó (kể cả bản đóng gói).
    const req = typeof require === 'function' ? require : undefined
    const staticPath = req?.('ffmpeg-static') as string | undefined
    if (staticPath) {
      const unpacked = staticPath.replace('app.asar', 'app.asar.unpacked')
      if (fs.existsSync(unpacked)) return { ffmpeg: unpacked, ffprobe: path.join(path.dirname(unpacked), probeName) }
      if (fs.existsSync(staticPath)) return { ffmpeg: staticPath, ffprobe: path.join(path.dirname(staticPath), probeName) }
    }
  } catch {
    // rơi xuống danh sách ứng viên
  }
  const candidates = [
    path.join(process.cwd(), 'node_modules', 'ffmpeg-static', exe),
    path.join(here, '..', '..', 'node_modules', 'ffmpeg-static', exe),
    path.join(here, '..', '..', '..', 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', exe),
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return { ffmpeg: c, ffprobe: path.join(path.dirname(c), probeName) }
  }
  return { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
}

function run(bin: string, args: string[], timeoutMs = 600_000): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const tail = String(stderr ?? '').slice(-800)
        const enoent = (err as NodeJS.ErrnoException).code === 'ENOENT'
        reject(
          new Error(
            enoent
              ? `Không tìm thấy ${path.basename(bin)} (đường dẫn app đang dùng: ${bin}). Chạy lại npm install trong thư mục app để tải ffmpeg kèm theo, hoặc đặt đường dẫn ffmpeg.exe trong Cài đặt.`
              : `${path.basename(bin)} lỗi: ${err.message}\n${tail}`,
          ),
        )
        return
      }
      resolve({ stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout)), stderr: String(stderr ?? '') })
    })
  })
}

export interface VideoProbe {
  frames: number
  fps: number
  width: number
  height: number
  durationSec: number
  hasAudio: boolean
}

export async function probeVideo(bins: FfmpegBins, file: string): Promise<VideoProbe> {
  try {
    return await probeWithFfprobe(bins, file)
  } catch {
    // ffprobe cạnh ffmpeg không có thì thử ffprobe trong PATH, cuối cùng đo bằng ffmpeg.
    if (bins.ffprobe !== 'ffprobe') {
      try {
        return await probeWithFfprobe({ ...bins, ffprobe: 'ffprobe' }, file)
      } catch {
        // rơi xuống đo bằng ffmpeg
      }
    }
    return probeWithFfmpeg(bins, file)
  }
}

async function probeWithFfprobe(bins: FfmpegBins, file: string): Promise<VideoProbe> {
  const { stdout } = await run(bins.ffprobe, [
    '-v', 'error',
    '-count_frames',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate,avg_frame_rate,nb_read_frames,duration',
    '-of', 'json',
    file,
  ])
  const data = JSON.parse(stdout.toString('utf8')) as {
    streams?: { width?: number; height?: number; r_frame_rate?: string; avg_frame_rate?: string; nb_read_frames?: string; duration?: string }[]
  }
  const st = data.streams?.[0] ?? {}
  const parseRate = (r?: string) => {
    if (!r) return 24
    const [a, b] = r.split('/').map(Number)
    return b ? a / b : a || 24
  }
  const fps = parseRate(st.avg_frame_rate ?? st.r_frame_rate)
  const durationSec = Number(st.duration ?? 0)
  let frames = Number(st.nb_read_frames ?? 0)
  if (!frames && durationSec > 0) frames = Math.round(durationSec * fps)

  const audio = await run(bins.ffprobe, [
    '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file,
  ]).catch(() => ({ stdout: Buffer.alloc(0), stderr: '' }))
  return {
    frames,
    fps,
    width: st.width ?? 0,
    height: st.height ?? 0,
    durationSec,
    hasAudio: audio.stdout.toString('utf8').trim().length > 0,
  }
}

async function probeWithFfmpeg(bins: FfmpegBins, file: string): Promise<VideoProbe> {
  // ffmpeg -i in thông tin stream ra stderr và thoát mã 1: đọc stderr trực tiếp.
  const stderr = await new Promise<string>((resolve, reject) => {
    execFile(bins.ffmpeg, ['-hide_banner', '-i', file], { timeout: 120_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, _stdout, se) => {
      const text = String(se ?? '')
      if (text.includes('Stream')) resolve(text)
      else reject(new Error(`ffmpeg lỗi: ${err?.message ?? 'không đọc được file'}\n${text.slice(-800)}`))
    })
  })
  const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr)
  const durationSec = dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : 0
  const videoLine = stderr.split('\n').find((l) => /Stream .*Video:/.test(l)) ?? ''
  const dim = /(\d{2,5})x(\d{2,5})/.exec(videoLine)
  const fpsM = /([\d.]+) fps/.exec(videoLine)
  const fps = fpsM ? Number(fpsM[1]) : 24
  const hasAudio = /Stream .*Audio:/.test(stderr)
  // Đếm frame thật bằng decode copy sang null.
  let frames = Math.round(durationSec * fps)
  try {
    const { stderr: countErr } = await run(bins.ffmpeg, ['-hide_banner', '-i', file, '-map', '0:v:0', '-f', 'null', '-'])
    const m = [...countErr.matchAll(/frame=\s*(\d+)/g)].pop()
    if (m) frames = Number(m[1])
  } catch {
    // giữ ước lượng duration*fps
  }
  return {
    frames,
    fps,
    width: dim ? Number(dim[1]) : 0,
    height: dim ? Number(dim[2]) : 0,
    durationSec,
    hasAudio,
  }
}

/** Trích đúng frame chỉ số 0-based ra PNG. */
export async function extractFramePng(
  bins: FfmpegBins,
  video: string,
  frameIndex: number,
  outPng: string
): Promise<void> {
  fs.mkdirSync(path.dirname(outPng), { recursive: true })
  await run(bins.ffmpeg, [
    '-y', '-v', 'error',
    '-i', video,
    '-vf', `select='eq(n\\,${frameIndex})'`,
    '-vsync', 'vfr',
    '-frames:v', '1',
    outPng,
  ])
  if (!fs.existsSync(outPng)) throw new Error(`Không trích được frame ${frameIndex} từ ${path.basename(video)}`)
}

/** Trích frame thu nhỏ JPEG (cho Agent vision) trả Buffer. */
export async function extractFrameJpeg(
  bins: FfmpegBins,
  video: string,
  frameIndex: number,
  width = 512
): Promise<Buffer> {
  const { stdout } = await run(bins.ffmpeg, [
    '-v', 'error',
    '-i', video,
    '-vf', `select='eq(n\\,${frameIndex})',scale=${width}:-2`,
    '-vsync', 'vfr',
    '-frames:v', '1',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-q:v', '4',
    'pipe:1',
  ])
  if (stdout.length === 0) throw new Error(`Không trích được frame QC ${frameIndex}`)
  return stdout
}

/** Thu nhỏ ảnh tĩnh thành JPEG Buffer (gửi Agent vision chấm QC). */
export async function imageJpegBuffer(
  bins: FfmpegBins,
  imageFile: string,
  width = 768
): Promise<Buffer> {
  const { stdout } = await run(bins.ffmpeg, [
    '-v', 'error',
    '-i', imageFile,
    '-vf', `scale=${width}:-2`,
    '-frames:v', '1',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-q:v', '4',
    'pipe:1',
  ])
  if (stdout.length === 0) throw new Error(`Không đọc được ảnh ${path.basename(imageFile)}`)
  return stdout
}

/** Gray 64x64 raw của một frame (để so khớp tương đồng). */
async function frameGray64(bins: FfmpegBins, video: string, frameIndex: number): Promise<Buffer> {
  const { stdout } = await run(bins.ffmpeg, [
    '-v', 'error',
    '-i', video,
    '-vf', `select='eq(n\\,${frameIndex})',scale=64:64,format=gray`,
    '-vsync', 'vfr',
    '-frames:v', '1',
    '-f', 'rawvideo',
    'pipe:1',
  ])
  return stdout
}

/** Độ tương đồng 0..1 (1 = giống hệt) giữa hai frame. */
export async function frameSimilarity(
  bins: FfmpegBins,
  a: { video: string; frame: number },
  b: { video: string; frame: number }
): Promise<number> {
  const [ga, gb] = await Promise.all([
    frameGray64(bins, a.video, a.frame),
    frameGray64(bins, b.video, b.frame),
  ])
  const n = Math.min(ga.length, gb.length)
  if (n === 0) return 0
  let sum = 0
  for (let i = 0; i < n; i++) sum += Math.abs(ga[i] - gb[i])
  const mad = sum / n
  return Math.max(0, 1 - mad / 255)
}

/**
 * Đếm số frame đầu của take sau trùng với cuối take trước (khớp CONTINUE).
 * Take sau sinh từ frame (framesUsedPrev-3) của take trước nên frame k của
 * take sau xấp xỉ frame (framesUsedPrev-3+k) của take trước với k=0,1,2.
 * Trả số frame trùng dẫn đầu (0..maxDrop); lỗi đo -> null (caller dự phòng 3).
 */
export async function measureJoinOverlap(
  bins: FfmpegBins,
  prev: { video: string; framesUsed: number },
  next: { video: string },
  maxDrop = 6
): Promise<{ overlap: number; similarities: number[] } | null> {
  try {
    const sims: number[] = []
    let overlap = 0
    for (let k = 0; k <= maxDrop; k++) {
      const prevIdx = Math.min(prev.framesUsed - 3 + k, prev.framesUsed - 1)
      if (prevIdx < 0) return null
      const s = await frameSimilarity(bins, { video: next.video, frame: k }, { video: prev.video, frame: prevIdx })
      sims.push(Math.round(s * 1000) / 1000)
      if (s >= 0.9) overlap = k + 1
      else break
    }
    return { overlap: Math.min(overlap, maxDrop), similarities: sims }
  } catch {
    return null
  }
}

export interface StitchSegment {
  video: string
  /** Frame bắt đầu lấy trong take (sau khi bỏ trùng). */
  startFrame: number
  /** Số frame đóng góp vào timeline. */
  frameCount: number
  hasAudio: boolean
}

export interface StitchResult {
  totalFrames: number
  adjustedLastBy: number
  paddedFrames: number
}

/**
 * Ghép các segment frame-accurate thành master 24fps.
 * - Mỗi segment: trim đúng [startFrame, startFrame+frameCount).
 * - Thoại: audio cắt tại cùng biên frame (startFrame/24, frameCount/24).
 * - Tổng frame phải bằng targetFrames: lệch thì chỉnh segment cuối
 *   (thiếu -> tpad lặp frame cuối; thừa -> cắt bớt).
 */
export async function stitchSegments(
  bins: FfmpegBins,
  segments: StitchSegment[],
  outFile: string,
  opts: { keepAudio: boolean; targetFrames: number; fps?: number }
): Promise<StitchResult> {
  const fps = opts.fps ?? 24
  if (segments.length === 0) throw new Error('Không có segment nào để ghép')
  fs.mkdirSync(path.dirname(outFile), { recursive: true })

  const sum = segments.reduce((a, s) => a + s.frameCount, 0)
  const diff = opts.targetFrames - sum
  const adjusted = segments.map((s) => ({ ...s }))
  let paddedFrames = 0
  if (diff !== 0) {
    const last = adjusted[adjusted.length - 1]
    if (diff > 0) {
      // Cần thêm frame: lấy thêm từ take cuối nếu còn, thiếu nữa thì tpad.
      const probe = await probeVideo(bins, last.video)
      const available = Math.max(0, probe.frames - (last.startFrame + last.frameCount))
      const takeMore = Math.min(diff, available)
      last.frameCount += takeMore
      paddedFrames = diff - takeMore
    } else {
      last.frameCount = Math.max(1, last.frameCount + diff)
    }
  }

  const args: string[] = ['-y', '-v', 'error']
  for (const s of adjusted) args.push('-i', s.video)

  const filters: string[] = []
  const vLabels: string[] = []
  const aLabels: string[] = []
  adjusted.forEach((s, i) => {
    const end = s.startFrame + s.frameCount
    filters.push(
      `[${i}:v]trim=start_frame=${s.startFrame}:end_frame=${end},setpts=PTS-STARTPTS,fps=${fps}[v${i}]`
    )
    vLabels.push(`[v${i}]`)
    if (opts.keepAudio) {
      const aStart = (s.startFrame / fps).toFixed(4)
      const aDur = (s.frameCount / fps).toFixed(4)
      if (s.hasAudio) {
        filters.push(`[${i}:a]atrim=start=${aStart}:duration=${aDur},asetpts=PTS-STARTPTS[a${i}]`)
      } else {
        filters.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${aDur}[a${i}]`)
      }
      aLabels.push(`[a${i}]`)
    }
  })
  let vOut = 'vout'
  if (adjusted.length === 1) {
    vOut = 'v0'
  } else {
    filters.push(`${vLabels.join('')}concat=n=${adjusted.length}:v=1:a=0[vout]`)
  }
  if (paddedFrames > 0) {
    filters.push(`[${vOut}]tpad=stop_mode=clone:stop_duration=${(paddedFrames / fps).toFixed(4)}[vpad]`)
    vOut = 'vpad'
  }
  let aOut: string | null = null
  if (opts.keepAudio) {
    if (adjusted.length === 1) aOut = 'a0'
    else {
      filters.push(`${aLabels.join('')}concat=n=${adjusted.length}:v=0:a=1[aout]`)
      aOut = 'aout'
    }
    if (paddedFrames > 0) {
      filters.push(`[${aOut}]apad=pad_dur=${(paddedFrames / fps).toFixed(4)}[apad]`)
      aOut = 'apad'
    }
  }

  args.push('-filter_complex', filters.join(';'))
  args.push('-map', `[${vOut}]`)
  if (aOut) args.push('-map', `[${aOut}]`, '-c:a', 'aac', '-b:a', '160k')
  else args.push('-an')
  args.push(
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16',
    '-pix_fmt', 'yuv420p', '-r', String(fps),
    '-movflags', '+faststart',
    outFile
  )
  await run(bins.ffmpeg, args)

  const probe = await probeVideo(bins, outFile)
  return { totalFrames: probe.frames, adjustedLastBy: diff, paddedFrames }
}

export interface FadeStitchResult {
  durationSec: number
  width: number
  height: number
}

/**
 * Ghép 2–10 clip thư viện thành một video, chèn chuyển cảnh fade
 * (mặc định 0,5 giây) tại mọi mối ghép. Mọi clip được crop giữa
 * khung về tỷ lệ chuẩn gần nhất với clip đầu rồi scale về cùng
 * kích thước; audio crossfade tương ứng (clip không có tiếng được
 * đệm im lặng).
 */
export async function stitchWithFade(
  bins: FfmpegBins,
  clips: string[],
  outFile: string,
  opts: { fadeSec?: number; fps?: number } = {}
): Promise<FadeStitchResult> {
  const fade = opts.fadeSec ?? 0.5
  const fps = opts.fps ?? 24
  if (clips.length < 2) throw new Error('Cần ít nhất 2 clip để ghép')
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  const probes: VideoProbe[] = []
  for (const c of clips) probes.push(await probeVideo(bins, c))
  // Tỷ lệ chuẩn gần nhất với clip đầu; mọi clip được crop giữa khung về
  // đúng tỷ lệ này (không đệm đen), rồi scale về kích thước chuẩn.
  const STANDARD_ASPECTS: [number, number][] = [
    [9, 16], [16, 9], [1, 1], [3, 4], [4, 3], [4, 5], [5, 4], [21, 9],
  ]
  const firstAspect = probes[0].width / probes[0].height
  const [aw, ah] = STANDARD_ASPECTS.reduce((best, cur) =>
    Math.abs(cur[0] / cur[1] - firstAspect) < Math.abs(best[0] / best[1] - firstAspect) ? cur : best
  )
  const aspect = aw / ah
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  let W = even(probes[0].width)
  let H = even(W / aspect)
  if (H > probes[0].height) {
    H = even(probes[0].height)
    W = even(H * aspect)
  }
  const durations = probes.map((p) => Math.max(0.2, p.durationSec))

  const args: string[] = ['-y', '-v', 'error']
  for (const c of clips) args.push('-i', c)
  const filters: string[] = []
  clips.forEach((_, i) => {
    // Crop giữa khung về tỷ lệ chuẩn: cắt chiều thừa, giữ nguyên phần giữa.
    const cw = even(Math.min(probes[i].width, probes[i].height * aspect))
    const ch = even(Math.min(probes[i].height, probes[i].width / aspect))
    filters.push(
      `[${i}:v]crop=${cw}:${ch}:(iw-${cw})/2:(ih-${ch})/2,scale=${W}:${H},setsar=1,fps=${fps},format=yuv420p,setpts=PTS-STARTPTS[v${i}]`
    )
    if (probes[i].hasAudio) {
      filters.push(`[${i}:a]aresample=48000,asetpts=PTS-STARTPTS[a${i}]`)
    } else {
      filters.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${durations[i].toFixed(3)}[a${i}]`)
    }
  })
  let vCur = 'v0'
  let aCur = 'a0'
  let elapsed = durations[0]
  for (let i = 1; i < clips.length; i++) {
    const offset = Math.max(0, elapsed - fade)
    const vNext = i === clips.length - 1 ? 'vout' : `vx${i}`
    const aNext = i === clips.length - 1 ? 'aout' : `ax${i}`
    filters.push(`[${vCur}][v${i}]xfade=transition=fade:duration=${fade}:offset=${offset.toFixed(3)}[${vNext}]`)
    filters.push(`[${aCur}][a${i}]acrossfade=d=${fade}[${aNext}]`)
    vCur = vNext
    aCur = aNext
    elapsed += durations[i] - fade
  }
  args.push('-filter_complex', filters.join(';'))
  args.push('-map', '[vout]', '-map', '[aout]')
  args.push(
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16',
    '-pix_fmt', 'yuv420p', '-r', String(fps),
    '-c:a', 'aac', '-b:a', '160k',
    '-movflags', '+faststart',
    outFile
  )
  await run(bins.ffmpeg, args)
  const probe = await probeVideo(bins, outFile)
  return { durationSec: probe.durationSec, width: probe.width, height: probe.height }
}

/** Segment đen dự phòng khi shot không có take nào (giữ đúng tổng frame). */
export async function makeBlackSegment(
  bins: FfmpegBins,
  outFile: string,
  frames: number,
  width: number,
  height: number,
  fps = 24
): Promise<void> {
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  await run(bins.ffmpeg, [
    '-y', '-v', 'error',
    '-f', 'lavfi',
    '-i', `color=c=black:s=${width}x${height}:r=${fps}`,
    '-frames:v', String(frames),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    outFile,
  ])
}

/** Trích audio 16kHz mono WAV (cho ASR qua Agent). */
export async function extractAudioWav(bins: FfmpegBins, video: string): Promise<Buffer> {
  const { stdout } = await run(bins.ffmpeg, [
    '-v', 'error',
    '-i', video,
    '-vn', '-ac', '1', '-ar', '16000',
    '-f', 'wav',
    'pipe:1',
  ])
  return stdout
}

/** Mức âm lượng trung bình (dB) — kiểm tra có tiếng nói thật. */
export async function audioMeanVolumeDb(bins: FfmpegBins, video: string): Promise<number | null> {
  try {
    const { stderr } = await run(bins.ffmpeg, [
      '-v', 'info',
      '-i', video,
      '-vn', '-af', 'volumedetect',
      '-f', 'null', '-',
    ])
    const m = stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)
    return m ? Number(m[1]) : null
  } catch {
    return null
  }
}
