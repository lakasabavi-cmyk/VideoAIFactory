import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initProjectStore, loadProject, projectDir, saveProject } from '../electron/main/projectStore'
import type { ProjectState } from '../src/lib/pipeline/types'

test('store: đóng app giữa chừng → mở lại shot dở về pending, project paused', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vaf-store-'))
  try {
    initProjectStore(join(root, 'projects'))
    const now = new Date().toISOString()
    const state: ProjectState = {
      projectId: 'prj-kill',
      createdAt: now,
      updatedAt: now,
      params: {
        videoKind: 'short',
        durationSec: 16,
        content: 'x',
        genres: [],
        aspectRatio: '9:16',
        audioMode: 'cam',
      },
      idea: { text: 'x', source: 'user' },
      stage: 'render',
      runStatus: 'running',
      shots: [],
      batches: [{ id: 'B1', shotIds: ['S1', 'S2'], estimatedMinutes: 20, sceneBlocks: ['A'] }],
      currentBatchIndex: 0,
      shotStates: {
        S1: { shotId: 'S1', status: 'done', selectedTakeId: 'S1-t1', takes: [{ id: 'S1-t1', seed: 5, score: 9, file: 'takes/S1_take1.mp4' }] },
        S2: { shotId: 'S2', status: 'running', takes: [] },
      },
      gpuBusySecThisSession: 120,
      warnings: [],
      resting: { reason: 'x', tempC: 82, untilBelowC: 60, restingSince: now, minRestSec: 300 },
    }
    saveProject(state)
    assert.ok(existsSync(join(projectDir('prj-kill'), 'state.json')))
    const raw = JSON.parse(await readFile(join(projectDir('prj-kill'), 'state.json'), 'utf8'))
    assert.equal(raw.runStatus, 'running', 'file trên đĩa giữ nguyên trạng thái lúc đóng app')

    const loaded = loadProject('prj-kill')
    assert.ok(loaded)
    assert.equal(loaded.runStatus, 'paused', 'mở lại → paused chờ Chạy tiếp')
    assert.equal(loaded.shotStates['S2'].status, 'pending', 'shot đang render dở → pending')
    assert.equal(loaded.shotStates['S1'].status, 'done', 'shot xong giữ nguyên, không render lại')
    assert.equal(loaded.shotStates['S1'].selectedTakeId, 'S1-t1')
    assert.equal(loaded.resting, null)
    assert.ok(loaded.pauseReason?.includes('Chạy tiếp'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
