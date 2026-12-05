// Kho SQL cho tab Test động tác: SQLite một file (motion-tests.db)
// trong userData, bảng motion_tests. Dùng sql.js (wasm-inline) vì
// Electron 27/Node 18 chưa có node:sqlite và app không thêm native
// module. Mỗi lần ghi xuất file nguyên tử tmp+rename như các kho khác.
import fs from 'node:fs'
import path from 'node:path'
import initSqlJs, { type SqlJsDatabase } from 'sql.js/dist/sql-wasm-inline.js'
import type { MotionGroundingKind, MotionTestRecord, MotionTestStatus } from '../../src/lib/pipeline/motionTest'
import { log } from './logger'

let rootDir: string | null = null
let db: SqlJsDatabase | null = null
let dbReady: Promise<SqlJsDatabase> | null = null

export function initMotionTestStore(dir: string): void {
  rootDir = dir
  fs.mkdirSync(dir, { recursive: true })
  db = null
  dbReady = null
}

function dbPath(): string {
  if (!rootDir) throw new Error('MotionTestStore chưa được khởi tạo')
  return path.join(rootDir, 'motion-tests.db')
}

export function motionTestsDir(): string {
  if (!rootDir) throw new Error('MotionTestStore chưa được khởi tạo')
  const dir = path.join(rootDir, 'motion-tests')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS motion_tests (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  character_id TEXT NOT NULL,
  character_name TEXT NOT NULL,
  refmod_file TEXT NOT NULL,
  prompt TEXT NOT NULL,
  agent_prompt TEXT NOT NULL,
  seed INTEGER NOT NULL,
  aspect TEXT NOT NULL,
  duration_sec REAL NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  topic TEXT NOT NULL,
  movement TEXT NOT NULL,
  camera_angle TEXT NOT NULL DEFAULT '',
  camera_move TEXT NOT NULL DEFAULT '',
  expression TEXT NOT NULL,
  setting TEXT NOT NULL,
  grounding_kind TEXT NOT NULL DEFAULT 'none',
  grounded INTEGER NOT NULL DEFAULT 0,
  grounding_warning TEXT NOT NULL DEFAULT '',
  reference_names TEXT NOT NULL DEFAULT '',
  video_file TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT NOT NULL DEFAULT '',
  parent_id TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT '',
  finished_at TEXT NOT NULL DEFAULT '',
  render_sec REAL NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'test',
  source_ids TEXT NOT NULL DEFAULT '',
  token_in INTEGER NOT NULL DEFAULT 0,
  token_out INTEGER NOT NULL DEFAULT 0,
  token_thinking INTEGER NOT NULL DEFAULT 0,
  token_calls INTEGER NOT NULL DEFAULT 0,
  outfit TEXT NOT NULL DEFAULT ''
)`

async function ensureDb(): Promise<SqlJsDatabase> {
  if (db) return db
  if (!dbReady) {
    dbReady = (async () => {
      const SQL = await initSqlJs()
      const file = dbPath()
      const loaded = fs.existsSync(file) ? new SQL.Database(new Uint8Array(fs.readFileSync(file))) : new SQL.Database()
      loaded.run(CREATE_TABLE)
      // Cột thêm sau (nguồn gốc động tác): DB cũ chưa có thì bổ sung.
      for (const col of [
        "grounding_kind TEXT NOT NULL DEFAULT 'none'",
        'grounded INTEGER NOT NULL DEFAULT 0',
        "grounding_warning TEXT NOT NULL DEFAULT ''",
        "reference_names TEXT NOT NULL DEFAULT ''",
        "kind TEXT NOT NULL DEFAULT 'test'",
        "source_ids TEXT NOT NULL DEFAULT ''",
        'token_in INTEGER NOT NULL DEFAULT 0',
        'token_out INTEGER NOT NULL DEFAULT 0',
        'token_thinking INTEGER NOT NULL DEFAULT 0',
        'token_calls INTEGER NOT NULL DEFAULT 0',
        "outfit TEXT NOT NULL DEFAULT ''",
      ]) {
        try {
          loaded.run(`ALTER TABLE motion_tests ADD COLUMN ${col}`)
        } catch {
          /* cột đã có */
        }
      }
      db = loaded
      persist()
      return loaded
    })()
  }
  return dbReady
}

function persist(): void {
  if (!db) return
  const file = dbPath()
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, Buffer.from(db.export()))
  fs.renameSync(tmp, file)
}

function rowToRecord(row: Record<string, unknown>): MotionTestRecord {
  return {
    id: String(row.id ?? ''),
    batchId: String(row.batch_id ?? ''),
    createdAt: String(row.created_at ?? ''),
    characterId: String(row.character_id ?? ''),
    characterName: String(row.character_name ?? ''),
    refmodFile: String(row.refmod_file ?? ''),
    prompt: String(row.prompt ?? ''),
    agentPrompt: String(row.agent_prompt ?? ''),
    seed: Number(row.seed ?? 0),
    aspect: String(row.aspect ?? '9:16'),
    durationSec: Number(row.duration_sec ?? 3),
    width: Number(row.width ?? 736),
    height: Number(row.height ?? 1280),
    topic: String(row.topic ?? ''),
    movement: String(row.movement ?? ''),
    cameraAngle: String(row.camera_angle ?? ''),
    cameraMove: String(row.camera_move ?? ''),
    expression: String(row.expression ?? ''),
    setting: String(row.setting ?? ''),
    groundingKind: (String(row.grounding_kind ?? 'none') as MotionGroundingKind) || 'none',
    grounded: Number(row.grounded ?? 0) === 1,
    groundingWarning: String(row.grounding_warning ?? ''),
    referenceNames: String(row.reference_names ?? ''),
    videoFile: String(row.video_file ?? ''),
    status: (String(row.status ?? 'pending') as MotionTestStatus) || 'pending',
    error: String(row.error ?? ''),
    parentId: String(row.parent_id ?? ''),
    startedAt: String(row.started_at ?? ''),
    finishedAt: String(row.finished_at ?? ''),
    renderSec: Number(row.render_sec ?? 0),
    kind: String(row.kind ?? 'test') === 'stitched' ? 'stitched' : 'test',
    sourceIds: String(row.source_ids ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    tokenIn: Number(row.token_in ?? 0),
    tokenOut: Number(row.token_out ?? 0),
    tokenThinking: Number(row.token_thinking ?? 0),
    tokenCalls: Number(row.token_calls ?? 0),
    outfit: String(row.outfit ?? ''),
  }
}

const COLUMNS =
  'id, batch_id, created_at, character_id, character_name, refmod_file, prompt, agent_prompt, seed, aspect, duration_sec, width, height, topic, movement, camera_angle, camera_move, expression, setting, grounding_kind, grounded, grounding_warning, reference_names, video_file, status, error, parent_id, started_at, finished_at, render_sec, kind, source_ids, token_in, token_out, token_thinking, token_calls, outfit'

export async function insertMotionTest(rec: MotionTestRecord): Promise<MotionTestRecord> {
  const database = await ensureDb()
  database.run(
    `INSERT INTO motion_tests (${COLUMNS}) VALUES (${COLUMNS.split(',').map(() => '?').join(',')})`,
    [
      rec.id, rec.batchId, rec.createdAt, rec.characterId, rec.characterName, rec.refmodFile,
      rec.prompt, rec.agentPrompt, rec.seed, rec.aspect, rec.durationSec, rec.width, rec.height,
      rec.topic, rec.movement, rec.cameraAngle, rec.cameraMove, rec.expression, rec.setting,
      rec.groundingKind, rec.grounded ? 1 : 0, rec.groundingWarning, rec.referenceNames, rec.videoFile, rec.status,
      rec.error, rec.parentId, rec.startedAt, rec.finishedAt, rec.renderSec, rec.kind, rec.sourceIds.join(','),
      rec.tokenIn, rec.tokenOut, rec.tokenThinking, rec.tokenCalls, rec.outfit,
    ],
  )
  persist()
  return rec
}

const PATCH_COLUMNS: Record<string, string> = {
  prompt: 'prompt',
  videoFile: 'video_file',
  status: 'status',
  error: 'error',
  startedAt: 'started_at',
  finishedAt: 'finished_at',
  renderSec: 'render_sec',
  width: 'width',
  height: 'height',
  durationSec: 'duration_sec',
}

export async function updateMotionTest(
  id: string,
  patch: Partial<MotionTestRecord>,
): Promise<MotionTestRecord | null> {
  const database = await ensureDb()
  const sets: string[] = []
  const values: unknown[] = []
  for (const [key, col] of Object.entries(PATCH_COLUMNS)) {
    const v = (patch as Record<string, unknown>)[key]
    if (v !== undefined) {
      sets.push(`${col} = ?`)
      values.push(v)
    }
  }
  if (sets.length === 0) return getMotionTest(id)
  database.run(`UPDATE motion_tests SET ${sets.join(', ')} WHERE id = ?`, [...values, id])
  persist()
  return getMotionTest(id)
}

export async function getMotionTest(id: string): Promise<MotionTestRecord | null> {
  const database = await ensureDb()
  const stmt = database.prepare(`SELECT ${COLUMNS} FROM motion_tests WHERE id = ?`)
  try {
    stmt.bind([id])
    if (!stmt.step()) return null
    return rowToRecord(stmt.getAsObject())
  } finally {
    stmt.free()
  }
}

export async function listMotionTests(): Promise<MotionTestRecord[]> {
  const database = await ensureDb()
  const stmt = database.prepare(`SELECT ${COLUMNS} FROM motion_tests ORDER BY created_at DESC, id DESC`)
  const out: MotionTestRecord[] = []
  try {
    while (stmt.step()) out.push(rowToRecord(stmt.getAsObject()))
  } finally {
    stmt.free()
  }
  return out
}

/** Xóa dòng SQL của một video test (file video do runner xóa). */
export async function deleteMotionTestRow(id: string): Promise<boolean> {
  const database = await ensureDb()
  const before = await getMotionTest(id)
  if (!before) return false
  database.run('DELETE FROM motion_tests WHERE id = ?', [id])
  persist()
  log('info', `Đã xóa bản ghi test động tác ${id} khỏi SQL`)
  return true
}
