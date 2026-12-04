import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildMockObjectInfo } from './fixtures/objectInfo'
import { prepareVideoGraph, prepareImageGraph } from '../electron/main/workflows'
import {
  buildRefmodFromTemplate,
  buildRefmodGraph,
  REFMOD_CANONICAL_EXTRACT_WIDGETS,
  REFMOD_CANONICAL_VAE,
  refmodNameForCharacter,
  resolveRefmodFile,
} from '../electron/main/refmod'
import type { RawGraph } from '../electron/main/graphExpand'

const appDir = join(import.meta.dirname, '..')

async function loadWorkflow(name: string): Promise<RawGraph> {
  return JSON.parse(await readFile(join(appDir, 'workflows', name), 'utf8')) as RawGraph
}

test('refmod: node Extract cổng động autogrow vẫn nối đủ 7 ảnh', () => {
  const info = JSON.parse(JSON.stringify(buildMockObjectInfo())) as Record<string, { input: { required: Record<string, unknown>; optional?: Record<string, unknown> } }>
  // Máy thật: Extract không khai báo cổng IMAGE tĩnh, chỉ có cổng động autogrow.
  info['MiniMaxH3RefModExtract'].input = {
    required: { vae: ['VAE'], name: ['STRING', {}] },
    optional: {
      images: ['COMFY_AUTOGROW_V3', { template: { input: { required: { image: ['IMAGE'] } } }, prefix: 'image_', min: 0, max: 20 }],
    },
  }
  const template = {
    '1': { class_type: 'MiniMaxH3RefModExtract', inputs: { name: 'x', vae: ['5', 0] } },
    '2': { class_type: 'MiniMaxH3RefModSave', inputs: { filename_prefix: 'x', mods: ['1', 0] } },
    '5': { class_type: 'VAELoader', inputs: { vae_name: 'minimax_h3_video_vae_fp16.safetensors' } },
  }
  const files = Array.from({ length: 7 }, (_, i) => `anh_${i + 1}.png`)
  const built = buildRefmodFromTemplate(template, info as never, files, 'prj-x_subject1')
  const extract = Object.values(built.api).find((n) => /extract/i.test(n.class_type))!
  for (let i = 0; i < 7; i++) assert.ok(extract.inputs[`images.image_${i + 1}`], `images.image_${i + 1} có link`)
  assert.equal(extract.inputs.name, 'prj-x_subject1')
})

test('refmod: workflow mẫu UI khớp workflow chuẩn — node, widget, VAE, cổng 7 trống', () => {
  const template = JSON.parse(readFileSync(join(process.cwd(), 'workflows/TaoRefModeNhanVat.json'), 'utf8'))
  const files = Array.from({ length: 7 }, (_, i) => `anh_${i + 1}.png`)
  const built = buildRefmodFromTemplate(template, buildMockObjectInfo() as never, files, 'prj-x_subject1')
  const extract = Object.values(built.api).find((n) => /extract/i.test(n.class_type))!
  for (let i = 0; i < 7; i++) {
    const link = extract.inputs[`refs_image.ref_image_${i}`] as [string, number]
    assert.ok(link, `ref_image_${i} có link`)
    assert.equal(built.api[link[0]].class_type, 'LoadImage')
    assert.equal(built.api[link[0]].inputs.image, files[i], `ref_image_${i} nhận ảnh ${i + 1}`)
  }
  assert.equal(extract.inputs['refs_image.ref_image_7'], undefined, 'cổng 7 để trống như workflow chuẩn')
  assert.equal(extract.inputs.name, 'prj-x_subject1')
  for (const [key, value] of Object.entries(REFMOD_CANONICAL_EXTRACT_WIDGETS)) {
    assert.deepEqual(extract.inputs[key], value, `widget ${key} khớp workflow chuẩn`)
  }
  const vaeLink = extract.inputs.vae as [string, number]
  assert.ok(Array.isArray(vaeLink), 'Extract nối VAE')
  assert.equal(built.api[vaeLink[0]].class_type, 'VAELoader')
  assert.equal(built.api[vaeLink[0]].inputs.vae_name, REFMOD_CANONICAL_VAE)
  const save = Object.values(built.api).find((n) => /refmodsave/i.test(n.class_type))!
  assert.equal(save.inputs.filename_prefix, 'prj-x_subject1')
  assert.equal(save.inputs.subfolder, '')
  assert.deepEqual(save.inputs.mods, [Object.keys(built.api).find((id) => built.api[id] === extract), 0])
  const types = Object.values(built.api).map((n) => n.class_type).sort()
  assert.deepEqual(types, [
    'LoadImage', 'LoadImage', 'LoadImage', 'LoadImage', 'LoadImage', 'LoadImage', 'LoadImage',
    'MiniMaxH3RefModExtract', 'MiniMaxH3RefModSave', 'VAELoader',
  ])
})

test('refmod: loại góc hỏng thì nén ảnh gọn từ cổng 0, không sót ảnh mẫu', () => {
  const template = JSON.parse(readFileSync(join(process.cwd(), 'workflows/TaoRefModeNhanVat.json'), 'utf8'))
  // 5.7 loại 2 góc: còn 5 ảnh (front + 4 góc đạt), thứ tự đã nén ở pipeline.
  const files = ['front.png', 'full_body.png', 'crying.png', 'head_down.png', 'head_up.png']
  const built = buildRefmodFromTemplate(template, buildMockObjectInfo() as never, files, 'meo_nam')
  const extract = Object.values(built.api).find((n) => /extract/i.test(n.class_type))!
  for (let i = 0; i < 5; i++) {
    const link = extract.inputs[`refs_image.ref_image_${i}`] as [string, number]
    assert.ok(link, `ref_image_${i} có link`)
    assert.equal(built.api[link[0]].inputs.image, files[i], `cổng ${i} nhận ảnh nén thứ ${i + 1}`)
  }
  for (let i = 5; i < 8; i++) {
    assert.equal(extract.inputs[`refs_image.ref_image_${i}`], undefined, `cổng ${i} trống sau nén`)
  }
  const loadImages = Object.values(built.api).filter((n) => n.class_type === 'LoadImage')
  assert.equal(loadImages.length, 5, 'chỉ 5 LoadImage vào graph')
  assert.ok(
    !JSON.stringify(built.api).includes('5MP_Qwen_image_2.1_00002'),
    'không còn ảnh mẫu của template trong graph',
  )
})

test('refmod: tên file theo nhân vật, Extract và Save dùng chung', () => {
  assert.equal(
    refmodNameForCharacter({ characterId: 'meo-nam', projectId: 'prj-1' }),
    'VideoAiFactory_meo_nam',
  )
  assert.equal(
    refmodNameForCharacter({ suggestedName: 'Mèo Nấm', projectId: 'prj-abc' }),
    'VideoAiFactory_meo_nam_prj_abc',
  )
})

test('refmod: spec không khai cổng ảnh thì dùng cổng chuẩn refs_image.ref_image_0..6', () => {
  const info = JSON.parse(JSON.stringify(buildMockObjectInfo())) as Record<string, { input: { required: Record<string, unknown>; optional?: Record<string, unknown> } }>
  info['MiniMaxH3RefModExtract'].input = { required: { vae: ['VAE'], name: ['STRING', {}] } }
  const template = {
    '1': { class_type: 'MiniMaxH3RefModExtract', inputs: { name: 'x', vae: ['5', 0] } },
    '2': { class_type: 'MiniMaxH3RefModSave', inputs: { filename_prefix: 'x', mods: ['1', 0] } },
    '5': { class_type: 'VAELoader', inputs: { vae_name: 'minimax_h3_video_vae_fp16.safetensors' } },
  }
  const files = Array.from({ length: 7 }, (_, i) => `anh_${i + 1}.png`)
  const built = buildRefmodFromTemplate(template, info as never, files, 'prj-x_subject1')
  const extract = Object.values(built.api).find((n) => /extract/i.test(n.class_type))!
  for (let i = 0; i < 7; i++) assert.ok(extract.inputs[`refs_image.ref_image_${i}`], `ref_image_${i} có link`)
  assert.equal(extract.inputs['refs_image.ref_image_7'], undefined, 'cổng 7 trống')
})

test('refmod: resolveRefmodFile lấy tên file thật khi Save thêm hậu tố', () => {
  assert.equal(resolveRefmodFile(['a.safetensors'], 'a.safetensors', []), 'a.safetensors')
  assert.equal(
    resolveRefmodFile(['prj-x_subject1_00001_.safetensors'], 'prj-x_subject1.safetensors', []),
    'prj-x_subject1_00001_.safetensors',
  )
  assert.equal(resolveRefmodFile(['khac.safetensors'], 'prj-x_subject1.safetensors', []), null)
  // Máy thật: combo liệt kê tên trần không đuôi.
  assert.equal(resolveRefmodFile(['lakasanguyen', 'prj-x_subject1'], 'prj-x_subject1.safetensors', []), 'prj-x_subject1')
})

test('converter: lệch thứ tự widget thì combo tự chữa (graph_preset)', async () => {
  const graph = await loadWorkflow('10eros_audio_refmod_goc_facefix_v2.json')
  const info = buildMockObjectInfo() as Record<string, { input: { required: Record<string, unknown> } }>
  // Spec thật lệch một vị trí: chèn thêm widget số trước graph_preset.
  const apply = info['MiniMaxH3RefModApply'].input.required
  const entries = Object.entries(apply)
  // Spec thật thiếu ô curve so với file UI: mọi giá trị sau seed trượt một vị trí.
  const kept = entries.filter(([n]) => n !== 'curve_shape')
  info['MiniMaxH3RefModApply'].input.required = Object.fromEntries(kept)
  const prepared = prepareVideoGraph(graph, info as never, {
    promptH3: '<Subject 1> test',
    framesUsed: 48,
    firstFrameName: 'prj_S1_first.png',
    lastFrameName: 'prj_S1_last.png',
    refmodFile: 'prj_subject1.safetensors',
    seed: 1,
    aspectRatio: '9:16',
    filenamePrefix: 'S1_take1',
    stage2Upscale: true,
  })
  const applyNode = prepared.conversion.api['140:179']
  assert.ok(applyNode, 'có node Apply 140:179')
  assert.equal(applyNode.inputs.curve_direction, 'constant', 'curve_direction đúng giá trị')
  assert.equal(typeof applyNode.inputs.curve_value, 'number', 'curve_value là số, không phải chữ linear')
})

test('converter: workflow video mở subgraph, bypass pass-through, gán đúng slot', async () => {
  const graph = await loadWorkflow('10eros_audio_refmod_goc_facefix_v3.json')
  const info = buildMockObjectInfo({ refmodFiles: ['prj_subject1.safetensors'] })
  const prep = prepareVideoGraph(graph, info, {
    promptH3: '<Subject 1> test prompt',
    framesUsed: 48,
    aspectRatio: '9:16',
    firstFrameName: 'prj_S1_first.png',
    lastFrameName: 'prj_S1_last.png',
    refmodFile: 'prj_subject1.safetensors',
    seed: 424242,
    filenamePrefix: 'video_factory/prj/S1_take1',
    stage2Upscale: true,
    testClip: false,
  })
  const api = prep.conversion.api

  // node trong subgraph có execId dạng "140:131"
  assert.ok(api['140:131'], 'có node ImageToVideo trong subgraph')
  assert.equal(api['140:131'].inputs.prompt, '<Subject 1> test prompt')
  assert.deepEqual(api['140:131'].inputs.first_frame, ['151', 0], 'first_frame nối từ LoadImage 151')
  assert.deepEqual(api['140:131'].inputs.last_frame, ['184', 0], 'FL2VA: last_frame nối từ LoadImage 184')
  assert.equal(api['151'].inputs.image, 'prj_S1_first.png')
  assert.equal(api['184'].inputs.image, 'prj_S1_last.png')

  // độ dài: PrimitiveFloat trong subgraph = genFrames/24
  assert.equal(api['140:133'].inputs.value, 56 / 24)
  // RefMod slot 1
  assert.equal(api['140:176'].inputs.mod_1, 'prj_subject1.safetensors')
  // seed cố định
  assert.equal(api['150'].inputs.seed, 424242)
  // prompt ở node ReferenceToVideo gốc
  assert.equal(api['221'].inputs.prompt, '<Subject 1> test prompt')
  assert.deepEqual(api['221'].inputs['ref_images.ref_image_0'], ['151', 0])

  // stage 2 đã bật: GetVideoComponents lấy VIDEO từ CreateVideo trong subgraph (140:130)
  assert.deepEqual(api['219'].inputs.video, ['140:130', 0])
  assert.ok(api['92'], 'SaveVideo FACE-FIXED có mặt')
  assert.equal(api['92'].inputs.filename_prefix, 'video_factory/prj/S1_take1_facefixed')
  assert.equal(api['155'].inputs.filename_prefix, 'video_factory/prj/S1_take1_original')

  // bypass pass-through: 144 (SigmaShift) và 181 (AudioSync) không xuất hiện,
  // model/latent chảy thẳng qua theo type
  assert.equal(api['140:144'], undefined)
  assert.equal(api['140:181'], undefined)
  assert.deepEqual(api['140:173'].inputs.model, ['140:127', 0], '173 nhận model thẳng từ UNETLoader 127 qua bypass 144')
  assert.deepEqual(api['140:126'].inputs.model, ['140:173', 0], '126 nhận model qua bypass 181')
  assert.deepEqual(api['140:125'].inputs.latent_image, ['140:131', 1], '125 nhận latent qua bypass 181')

  // node ghi chú frontend-only bị loại
  for (const node of Object.values(api)) {
    assert.notEqual(node.class_type, 'MarkdownNote')
    assert.notEqual(node.class_type, 'Note')
  }
})

test('converter: shot không khóa last frame thì LoadImage 184 bị loại', async () => {
  const graph = await loadWorkflow('10eros_audio_refmod_goc_facefix_v3.json')
  const info = buildMockObjectInfo({ refmodFiles: ['prj_subject1.safetensors'] })
  const prep = prepareVideoGraph(graph, info, {
    promptH3: '<Subject 1> x',
    framesUsed: 48,
    aspectRatio: '9:16',
    firstFrameName: 'prj_S3_first.png',
    refmodFile: 'prj_subject1.safetensors',
    seed: 7,
    filenamePrefix: 'video_factory/prj/S3_take1',
    stage2Upscale: true,
    testClip: false,
  })
  assert.equal(prep.conversion.api['184'], undefined, 'LoadImage last frame không link bị loại')
  assert.equal(prep.conversion.api['140:131'].inputs.last_frame, undefined)
})

test('converter: test clip tắt stage 2 → chuỗi FaceFix bị prune, chỉ còn ORIGINAL', async () => {
  const graph = await loadWorkflow('10eros_audio_refmod_goc_facefix_v3.json')
  const info = buildMockObjectInfo({ refmodFiles: ['prj_subject1.safetensors'] })
  const prep = prepareVideoGraph(graph, info, {
    promptH3: '<Subject 1> test',
    framesUsed: 48,
    aspectRatio: '9:16',
    firstFrameName: 'prj_refmod_test_first.png',
    refmodFile: 'prj_subject1.safetensors',
    seed: 99,
    filenamePrefix: 'video_factory/prj/refmod_test',
    stage2Upscale: true,
    testClip: true,
  })
  assert.equal(prep.conversion.api['92'], undefined, 'SaveVideo FACE-FIXED bị mute trong test clip')
  assert.equal(prep.conversion.api['219'], undefined, 'chuỗi FaceFix bị prune')
  assert.ok(prep.conversion.api['155'], 'SaveVideo ORIGINAL còn')
  assert.equal(prep.conversion.api['140:130'], undefined, 'CreateVideo stage 2 bypass → bị prune')
  assert.ok(prep.conversion.api['140:172'], 'CreateVideo stage 1 còn')
})

test('converter: workflow ảnh gán prompt/seed/aspect/size và slot Picture', async () => {
  const graph = await loadWorkflow('h3-image-v8.json')
  const info = buildMockObjectInfo()
  const prep = prepareImageGraph(graph, info, {
    prompt: 'editorial fashion photography, test',
    seed: 12345,
    aspectRatio: '3:4',
    megapixels: 16,
    referenceFiles: ['front.png', 'full.png'],
    filenamePrefix: 'video_factory/prj/datasheet_front',
  })
  const api = prep.conversion.api
  const promptNode = Object.values(api).find((n) => n.class_type === 'PrimitiveStringMultiline')
  assert.equal(promptNode?.inputs.value, 'editorial fashion photography, test')
  const noise = Object.values(api).find((n) => n.class_type === 'RandomNoise')
  assert.equal(noise?.inputs.noise_seed, 12345)
  const selector = Object.values(api).find((n) => n.class_type === 'ResolutionSelector')
  assert.equal(selector?.inputs.aspect_ratio, '3:4 (Portrait Standard)')
  const bool16 = Object.values(api).find((n) => n.class_type === 'PrimitiveBoolean' && n.inputs.value === true)
  assert.ok(bool16, 'boolean 16MP bật')
  const loads = Object.values(api).filter((n) => n.class_type === 'LoadImage')
  assert.equal(loads.length, 2, 'chỉ 2 slot Picture được dùng')
  assert.deepEqual(loads.map((n) => n.inputs.image).sort(), ['front.png', 'full.png'])
  const save = Object.values(api).find((n) => n.class_type === 'SaveImage')
  assert.equal(save?.inputs.filename_prefix, 'video_factory/prj/datasheet_front')
})

test('converter: workflow ảnh không reference → không slot Picture nào', async () => {
  const graph = await loadWorkflow('h3-image-v8.json')
  const info = buildMockObjectInfo()
  const prep = prepareImageGraph(graph, info, {
    prompt: 'x',
    seed: 1,
    aspectRatio: '3:4',
    megapixels: 16,
    referenceFiles: [],
    filenamePrefix: 'video_factory/prj/datasheet_front',
  })
  assert.equal(Object.values(prep.conversion.api).filter((n) => n.class_type === 'LoadImage').length, 0)
  assert.ok(Object.values(prep.conversion.api).some((n) => n.class_type === 'SaveImage'))
})

test('refmod: graph dự phòng khóa theo workflow chuẩn (cổng refs_image, widget, VAE, Save)', () => {
  const info = buildMockObjectInfo()
  const files = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png']
  const built = buildRefmodGraph(info, files, 'prj_subject1')
  assert.equal(built.expectedFile, 'prj_subject1.safetensors')
  const extract = Object.values(built.api).find((n) => n.class_type === 'MiniMaxH3RefModExtract')
  assert.ok(extract)
  assert.equal(extract.inputs.name, 'prj_subject1')
  for (const [key, value] of Object.entries(REFMOD_CANONICAL_EXTRACT_WIDGETS)) {
    assert.deepEqual(extract.inputs[key], value, `widget ${key} khớp workflow chuẩn`)
  }
  for (let i = 0; i < 7; i++) {
    const link = extract.inputs[`refs_image.ref_image_${i}`] as [string, number]
    assert.ok(Array.isArray(link), `ref_image_${i} có link`)
    assert.equal(built.api[link[0]].class_type, 'LoadImage')
    assert.equal(built.api[link[0]].inputs.image, files[i])
  }
  assert.equal(extract.inputs['refs_image.ref_image_7'], undefined, 'cổng 7 trống')
  assert.equal(extract.inputs['refs_video.ref_video_0'], undefined, 'không nối ảnh vào cổng video')
  const vaeLink = extract.inputs.vae as [string, number]
  assert.equal(built.api[vaeLink[0]].class_type, 'VAELoader')
  assert.equal(built.api[vaeLink[0]].inputs.vae_name, REFMOD_CANONICAL_VAE)
  const save = Object.values(built.api).find((n) => n.class_type === 'MiniMaxH3RefModSave')
  assert.ok(save, 'có node Save riêng như workflow chuẩn')
  assert.equal(save.inputs.filename_prefix, 'prj_subject1')
  assert.equal(save.inputs.subfolder, '')
})

test('refmod: workflow mẫu TaoRefModeNhanVat giữ thông số, nối 7 ảnh, đổi tên project', () => {
  const info = buildMockObjectInfo()
  const template = {
    '1': {
      class_type: 'MiniMaxH3RefModExtract',
      inputs: { name: 'VideoAiFactory', mode: 'Full Reference', identity: 500, vae: ['5', 0] },
    },
    '2': { class_type: 'MiniMaxH3RefModSave', inputs: { filename_prefix: 'VideoAiFactory', mods: ['1', 0] } },
    '5': { class_type: 'VAELoader', inputs: { vae_name: 'minimax_h3_video_vae_fp16.safetensors' } },
  }
  const files = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png']
  const built = buildRefmodFromTemplate(template as never, info, files, 'prj_subject1')
  assert.equal(built.expectedFile, 'prj_subject1.safetensors')
  const extract = built.api['1']
  assert.equal(extract.inputs.name, 'prj_subject1')
  for (const [key, value] of Object.entries(REFMOD_CANONICAL_EXTRACT_WIDGETS)) {
    assert.deepEqual(extract.inputs[key], value, `widget ${key} khớp workflow chuẩn`)
  }
  for (let i = 0; i < 7; i++) {
    const link = extract.inputs[`refs_image.ref_image_${i}`] as [string, number]
    assert.ok(Array.isArray(link), `ref_image_${i} có link`)
    assert.equal(built.api[link[0]].inputs.image, files[i])
  }
  assert.equal(extract.inputs['refs_image.ref_image_7'], undefined, 'cổng 7 trống')
  assert.deepEqual(extract.inputs.vae, ['5', 0], 'giữ link VAE của mẫu')
  assert.equal(built.api['5'].inputs.vae_name, REFMOD_CANONICAL_VAE)
  assert.equal(built.api['2'].inputs.filename_prefix, 'prj_subject1')
  assert.equal(built.api['2'].inputs.subfolder, '')
})

test('refmod: Extract 1 input ảnh → chuỗi ImageBatch gộp 6 ảnh', () => {
  const info = buildMockObjectInfo({ extractSingleImage: true })
  const files = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png']
  const built = buildRefmodGraph(info, files, 'prj_subject1')
  const extract = Object.values(built.api).find((n) => n.class_type === 'MiniMaxH3RefModExtract')
  assert.ok(extract)
  const link = extract.inputs.image as [string, number]
  assert.equal(built.api[link[0]].class_type, 'ImageBatch')
  assert.equal(Object.values(built.api).filter((n) => n.class_type === 'ImageBatch').length, 5)
  assert.equal(Object.values(built.api).filter((n) => n.class_type === 'LoadImage').length, 6)
})
