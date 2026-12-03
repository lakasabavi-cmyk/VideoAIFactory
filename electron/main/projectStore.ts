// Lưu trạng thái project bền vững (JSON trong userData/projects).
// Ghi nguyên tử tmp+rename sau mỗi shot/batch để pause/tắt máy đều
// chạy tiếp đúng chỗ.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { ProjectState } from '../../src/lib/pipeline/types'

function projectsDir(): string {
  const dir = path.join(app.getPath('userData'), 'projects')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function saveProject(state: ProjectState): void {
  const p = path.join(projectsDir(), `${state.projectId}.json`)
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  fs.renameSync(tmp, p)
}

export function loadProject(projectId: string): ProjectState | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(projectsDir(), `${projectId}.json`), 'utf8')
    ) as ProjectState
  } catch {
    return null
  }
}

export function listProjects(): ProjectState[] {
  try {
    return fs
      .readdirSync(projectsDir())
      .filter((f) => f.endsWith('.json'))
      .map((f) => loadProject(f.replace(/\.json$/, '')))
      .filter((p): p is ProjectState => p !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  } catch {
    return []
  }
}
