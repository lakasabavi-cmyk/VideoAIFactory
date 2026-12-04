// Nạp lát cắt trend cho Step 1: đọc file slice.json, hoặc chạy CLI của
// Trend Collector (`python -m trend_collector slice`) khi đường dẫn trỏ vào
// thư mục công cụ. Lỗi nạp → trả null để Step 1 lùi về hành vi cũ
// (Agent tự tìm kiếm, đánh dấu chưa kiểm chứng).
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseTrendSlice, type TrendSlice } from '../../src/lib/pipeline/trendSlice'
import { log } from './logger'

const SLICE_TIMEOUT_MS = 60_000

function runCollectorSlice(collectorDir: string, limit: number): Promise<string> {
  const candidates = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']
  const attempt = (idx: number): Promise<string> =>
    new Promise((resolve, reject) => {
      const cmd = candidates[idx]
      if (!cmd) {
        reject(new Error('Không tìm thấy Python để chạy Trend Collector'))
        return
      }
      execFile(
        cmd,
        ['-m', 'trend_collector', 'slice', '--limit', String(limit)],
        { cwd: collectorDir, timeout: SLICE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => {
          if (err) {
            const code = (err as NodeJS.ErrnoException).code
            if (code === 'ENOENT') {
              attempt(idx + 1).then(resolve, reject)
              return
            }
            reject(err)
            return
          }
          resolve(stdout)
        },
      )
    })
  return attempt(0)
}

/**
 * Đọc lát cắt trend từ đường dẫn cài đặt:
 * - file .json → đọc trực tiếp;
 * - thư mục chứa gói trend_collector → chạy CLI slice lấy JSON;
 * - thư mục chứa slice.json → đọc file đó.
 * Trả null khi không có/không đọc được (đã ghi log lý do).
 */
export async function loadTrendSlice(slicePath: string, limit = 15): Promise<TrendSlice | null> {
  const target = (slicePath ?? '').trim()
  if (!target) return null
  try {
    const stat = fs.statSync(target)
    if (stat.isFile()) {
      const slice = parseTrendSlice(fs.readFileSync(target, 'utf8'))
      log('info', `Đã nạp lát cắt kho trend: ${slice.count} trend từ ${target}`)
      return slice
    }
    if (stat.isDirectory()) {
      const sliceFile = path.join(target, 'slice.json')
      const hasPackage = fs.existsSync(path.join(target, 'trend_collector', '__main__.py'))
      if (hasPackage) {
        const text = await runCollectorSlice(target, limit)
        const slice = parseTrendSlice(text)
        log('info', `Đã lấy lát cắt kho trend qua Trend Collector: ${slice.count} trend`)
        return slice
      }
      if (fs.existsSync(sliceFile)) {
        const slice = parseTrendSlice(fs.readFileSync(sliceFile, 'utf8'))
        log('info', `Đã nạp lát cắt kho trend: ${slice.count} trend từ ${sliceFile}`)
        return slice
      }
      log('warn', `Thư mục kho trend không có gói trend_collector hay slice.json: ${target}`)
      return null
    }
    return null
  } catch (e) {
    log('warn', `Không nạp được kho trend (${target}): ${e instanceof Error ? e.message : String(e)} — Step 1 lùi về Agent tự tìm kiếm`)
    return null
  }
}
