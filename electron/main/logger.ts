// Nhật ký bền vững (v0.1.2, Hung 30/11 tối): toast báo lỗi ẩn nhanh quá,
// anh không đọc kịp — nên app ghi mọi sự kiện quan trọng ra file log dưới
// userData/logs/app.log, xem lại được từ mục "Nhật ký (log)" trong Cài đặt.
// Mọi thao tác log đều try/catch, KHÔNG bao giờ làm crash app. Không import
// 'electron' ở đây: main.ts gọi initLogger(app.getPath('userData')) lúc
// khởi động; chưa init thì log() lặng lẽ bỏ qua (để unit test được mà
// không cần Electron).
import fs from 'node:fs'
import path from 'node:path'

export const MAX_LOG_BYTES = 1_048_576 // 1 MB

let baseDir: string | null = null

export function initLogger(userDataPath: string): void {
  try {
    baseDir = path.join(userDataPath, 'logs')
    fs.mkdirSync(baseDir, { recursive: true })
  } catch {
    baseDir = null
  }
}

/** Đường dẫn file log ('' khi logger chưa init). Không throw. */
export function getLogPath(): string {
  try {
    return baseDir ? path.join(baseDir, 'app.log') : ''
  } catch {
    return ''
  }
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** Ghi 1 dòng log có timestamp. Không bao giờ throw. */
export function log(
  level: 'info' | 'warn' | 'error',
  message: string,
  details?: unknown
): void {
  try {
    if (!baseDir) return
    const file = path.join(baseDir, 'app.log')
    // Xoay đơn giản: file > 1 MB thì đổi tên thành app.log.1 rồi ghi mới.
    try {
      if (fs.statSync(file).size > MAX_LOG_BYTES) {
        try {
          fs.renameSync(file, file + '.1')
        } catch {
          try {
            fs.unlinkSync(file + '.1')
            fs.renameSync(file, file + '.1')
          } catch {
            // Không xoay được thì cắt file cũ, ghi tiếp.
            fs.writeFileSync(file, '')
          }
        }
      }
    } catch {
      // File chưa có — ghi mới bên dưới.
    }
    const detailStr =
      details === undefined
        ? ''
        : ' ' +
          (typeof details === 'string' ? details : JSON.stringify(details))
    fs.appendFileSync(file, `${stamp()} [${level}] ${message}${detailStr}\n`)
  } catch {
    // Logger không bao giờ làm crash app.
  }
}

/** Đọc ~N dòng cuối của log ('' khi chưa có file). Không throw. */
export function readLogTail(maxLines = 200): string {
  try {
    if (!baseDir) return ''
    const text = fs.readFileSync(path.join(baseDir, 'app.log'), 'utf8')
    const lines = text.split('\n')
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    return lines.slice(-Math.max(1, maxLines)).join('\n')
  } catch {
    return ''
  }
}

/** Xóa trắng file log. Không throw. */
export function clearLog(): void {
  try {
    if (!baseDir) return
    fs.writeFileSync(path.join(baseDir, 'app.log'), '')
  } catch {
    // ignore
  }
}
