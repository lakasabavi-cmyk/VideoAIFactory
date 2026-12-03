// Lưu trạng thái project bền vững: mỗi project một thư mục
// <projectsDir>/<projectId>/ chứa state.json + datasheet/keyframe/take/
// master. Ghi nguyên tử tmp+rename sau mỗi bước để pause/tắt máy đều
// chạy tiếp đúng chỗ. Module không import electron để test được:
// thư mục gốc do main tiêm vào qua initProjectStore.
import fs from 'node:fs'
import path from 'node:path'
import type { ProjectState } from '../../src/lib/pipeline/types'

let rootDir: string | null = null

export function initProjectStore(dir: string): void {
  rootDir = dir
  fs.mkdirSync(dir, { recursive: true })
}

export function projectsRoot(): string {
  if (!rootDir) throw new Error('ProjectStore chưa được khởi tạo')
  return rootDir
}

export function projectDir(projectId: string): string {
  const dir = path.join(projectsRoot(), projectId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** Chuẩn hóa trạng thái sau khi app đóng giữa chừng: shot đang chạy về pending. */
export function normalizeOnLoad(state: ProjectState): ProjectState {
  const shotStates = { ...state.shotStates }
  let changed = false
  for (const id of Object.keys(shotStates)) {
    if (shotStates[id].status === 'running') {
      shotStates[id] = { ...shotStates[id], status: 'pending' }
      changed = true
    }
  }
  if (state.runStatus === 'running') {
    return {
      ...state,
      shotStates,
      runStatus: 'paused',
      pauseReason: 'App đóng giữa chừng — bấm Chạy tiếp để chạy tiếp đúng shot dở',
      resting: null,
    }
  }
  return changed ? { ...state, shotStates } : state
}

export function saveProject(state: ProjectState): void {
  const dir = projectDir(state.projectId)
  const p = path.join(dir, 'state.json')
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  fs.renameSync(tmp, p)
}

export function loadProject(projectId: string): ProjectState | null {
  try {
    const p = path.join(projectsRoot(), projectId, 'state.json')
    const state = JSON.parse(fs.readFileSync(p, 'utf8')) as ProjectState
    return normalizeOnLoad(state)
  } catch {
    // Tương thích bản cũ: <id>.json ngay trong thư mục projects.
    try {
      const p = path.join(projectsRoot(), `${projectId}.json`)
      const state = JSON.parse(fs.readFileSync(p, 'utf8')) as ProjectState
      return normalizeOnLoad(state)
    } catch {
      return null
    }
  }
}

export function listProjects(): ProjectState[] {
  try {
    const root = projectsRoot()
    const out: ProjectState[] = []
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const p = loadProject(entry.name)
        if (p) out.push(p)
      } else if (entry.name.endsWith('.json')) {
        const p = loadProject(entry.name.replace(/\.json$/, ''))
        if (p && !out.some((x) => x.projectId === p.projectId)) out.push(p)
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  } catch {
    return []
  }
}
