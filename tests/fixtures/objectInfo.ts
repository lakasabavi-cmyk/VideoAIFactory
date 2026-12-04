/**
 * object_info giả cho mock ComfyUI: schema cho mọi node type xuất hiện trong
 * 2 workflow đóng gói + node Extract RefMod. Thứ tự widget inputs khớp thứ tự
 * widgets_values trong file workflow thật (converter map theo vị trí).
 */

export interface MockObjectInfoOptions {
  /** Danh sách file .safetensors trong models/refmods (mock cập nhật khi extract xong). */
  refmodFiles?: string[]
  /** Biến thể Extract chỉ 1 input ảnh (để test đường ImageBatch). */
  extractSingleImage?: boolean
}

type Spec = Record<string, unknown>

function winputs(specs: [string, unknown][]): Spec {
  const out: Spec = {}
  for (const [name, spec] of specs) out[name] = spec
  return out
}

const S = ['STRING', {}]
const I = ['INT', {}]
const F = ['FLOAT', {}]
const B = ['BOOLEAN', {}]
const COMBO = (options: string[]) => [options, {}]
const T = (type: string) => [type, {}]

function genWidgets(prefix: string, values: unknown[]): [string, unknown][] {
  return values.map((v, i) => {
    const name = `${prefix}${i}`
    if (typeof v === 'string') return [name, S]
    if (typeof v === 'boolean') return [name, B]
    if (typeof v === 'number') return [name, F]
    return [name, F]
  })
}

// widgets_values mẫu lấy từ workflow thật để sinh spec widget đúng số lượng
const LOADER_WIDGETS: unknown[] = [
  'lakasanguyen.safetensors', 'tien_to_to', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, 0, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, '(none)', 1, 1, null, null, null, null, null, null, null, null, null, null, null,
]
const APPLY_WIDGETS: unknown[] = [false, 1, 'constant', -1, 'fixed', 'linear', 1, '(none)', 'shuffle', 1, 0, '']
const TRACK_WIDGETS: unknown[] = [
  'auto', 0.5, 8, 8, 8, 'auto', 30, 120, 'auto', 'auto', true, 0.35, 'auto', 'auto', 0.5, 9, 'auto', 'auto', 1, 'auto', 1, 1, 1,
]
const SPATIAL_WIDGETS: unknown[] = [1280, 736, 'specific_size', 128, 32, 2, 4, 'earlier', 'linear', 32, 32, 256, 'earlier', 'linear', 0, false, 'off', 32]

export function buildMockObjectInfo(opts: MockObjectInfoOptions = {}): Record<string, any> {
  const refmodOptions = ['(none)', 'lakasanguyen.safetensors', ...(opts.refmodFiles ?? [])]
  const loaderSpecs: [string, unknown][] = []
  for (let i = 1; i <= 8; i++) {
    loaderSpecs.push(
      [`mod_${i}`, COMBO(refmodOptions)],
      [`strength_${i}`, F],
      [`copies_${i}`, I],
      [`components_${i}`, COMBO(['All', 'Visual', 'Audio'])],
      [`visual_strength_${i}`, F],
      [`audio_strength_${i}`, F],
    )
  }
  loaderSpecs.push(['show_info', COMBO(refmodOptions)], ['max_total_tokens', I])

  // Spec Extract khớp node thật của workflow chuẩn TaoRefModeNhanVat:
  // widget theo đúng thứ tự widgets_values, cổng ảnh autogrow
  // refs_image.ref_image_0..7 + refs_video riêng, vae nối VAELoader.
  const extractAutogrow = (prefix: string) =>
    ['COMFY_AUTOGROW_V3', { template: { input: { required: { image: ['IMAGE'] } } }, prefix, min: 0, max: 7 }] as unknown
  const extractRequired: Spec = winputs([
    ['name', S],
    ['mode', COMBO(['Compressed Reference', 'Full Reference', 'training', 'encode'])],
    ['concept_type', COMBO(['generic', 'identity', 'pose_motion', 'clothing', 'background', 'style'])],
    ['background_retention', F],
    ['ref_resolution', I],
    ['pool_h', I],
    ['pool_w', I],
    ['latent_frames', I],
    ['identity', I],
    ['merge', B],
    ['motion_only', B],
    ['multiplier', I],
    ['max_tokens', I],
    ['description', S],
    ['save', B],
  ])
  const extractOptional: Spec = opts.extractSingleImage
    ? { image: T('IMAGE'), vae: T('VAE') }
    : {
        refs_image: extractAutogrow('ref_image_'),
        refs_video: extractAutogrow('ref_video_'),
        refs_bundle: T('H3_REF_LIST'),
        mask: T('MASK'),
        av_encoder: T('MINIMAX_H3_AV_ENCODER'),
        vae: T('VAE'),
        mask_list: T('H3_MASK_LIST'),
        extraction_preset: COMBO(['manual', 'identity_encode', 'style_experimental', 'motion_sequence']),
        subfolder: S,
        budget_policy: COMBO(['truncate', 'error']),
        image_refs: COMBO(['stack', 'separate']),
      }

  return {
    // ---- loaders / primitive ----
    LoadImageOutput: {
      input: { required: winputs([['image', COMBO(['a.png'])], ['upload', ['BOOLEAN', {}]]]) },
      output: ['IMAGE', 'MASK'], output_name: ['IMAGE', 'MASK'],
    },
    LoadImage: { input: { required: winputs([['image', S]]) }, output: ['IMAGE', 'MASK'], output_name: ['IMAGE', 'MASK'] },
    LoadAudio: { input: { required: winputs([['audio', COMBO(['mock-audio.mp3'])]]) }, output: ['AUDIO'], output_name: ['AUDIO'] },
    SaveImage: { input: { required: winputs([['images', T('IMAGE')], ['filename_prefix', S]]) }, output: [], output_name: [], output_node: true },
    BasicGuider: { input: { required: winputs([['model', T('*')], ['conditioning', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    BasicScheduler: { input: { required: winputs([['scheduler', S], ['steps', I], ['denoise', F], ['model', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    CLIPLoader: { input: { required: winputs([['clip_name', S], ['type', S], ['device', S]]) }, output: ['*'], output_name: ['out'], output_node: false },
    ComfyMathExpression: { input: { required: winputs([['expression', S], ['values.a', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    CreateVideo: { input: { required: winputs([['fps', T('*')], ['bit_depth', S], ['color_space', S], ['chroma_subsampling', S], ['codec', S], ['images', T('*')], ['audio', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    GetVideoComponents: { input: { required: winputs([['video', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    H3FaceStitch: { input: { required: winputs([['paste_region', S], ['mask_dilation', I], ['feather', I], ['colour_match', I], ['blend', I], ['undetected_frames', S], ['feather_scales_with_crop', B], ['base_images', T('*')], ['refined_crops', T('*')], ['transform', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    H3FaceTrackCrop: { input: { required: winputs([['detector', S], ['confidence', F], ['crop_factor', I], ['canvas_width', I], ['canvas_height', I], ['canvas_mode', S], ['smooth_window', I], ['size_smooth_window', I], ['smooth_method', S], ['size_mode', S], ['identity_track', B], ['identity_threshold', F], ['select', S], ['fallback_detector', S], ['fallback_head_frac', F], ['select_index', I], ['identity_model', S], ['cut_detection', S], ['cut_threshold', I], ['absent_shots', S], ['X', I], ['Y', I], ['frame_index', I], ['images', T('*')], ['identity_reference', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    H3InjectVideoLatent: { input: { required: winputs([['av_latent', T('*')], ['images', T('*')], ['vae', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    H3PerFrameDenoise: { input: { required: winputs([['denoise_multiplier_small_face', I], ['denoise_multiplier_large_face', F], ['scale_mode', S], ['face_px_small', I], ['face_px_large', I], ['gamma', I], ['smooth_frames', I], ['model', T('*')], ['av_latent', T('*')], ['transform', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    KSamplerSelect: { input: { required: winputs([['sampler_name', S]]) }, output: ['*'], output_name: ['out'], output_node: false },
    MMH3SpatialSplitParams: { input: { required: winputs([['upscale_width', I], ['upscale_height', I], ['tile_size_mode', S], ['tile_width', I], ['tile_height', I], ['grid_rows', I], ['grid_cols', I], ['spatial_w_overlap', I], ['spatial_h_overlap', I], ['fade_width', I], ['fade_height', I], ['min_tile_size', I], ['overlap_mode', S], ['overlap_blend', S], ['masked_area_noise', I], ['brightness_match', B], ['dynamic_fade', S], ['dynamic_fade_min', I]]) }, output: ['*'], output_name: ['out'], output_node: false },
    MMH3TemporalSplitParams: { input: { required: winputs([['chunk_length', I], ['temporal_overlap', I], ['anchor_strength', F]]) }, output: ['*'], output_name: ['out'], output_node: false },
    MiniMaxH3NativeAudioLock: { input: { required: winputs([['model', T('*')], ['av_latent', T('*')], ['audio_vae', T('*')], ['audio', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    ModelAttentionBackend: { input: { required: winputs([['attention', S], ['model', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    RandomNoise: { input: { required: winputs([['noise_seed', I]]) }, output: ['*'], output_name: ['out'], output_node: false },
    SamplerCustomAdvanced: { input: { required: winputs([['noise', T('*')], ['guider', T('*')], ['sampler', T('*')], ['sigmas', T('*')], ['latent_image', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    UNETLoader: { input: { required: winputs([['unet_name', S], ['weight_dtype', S]]) }, output: ['*'], output_name: ['out'], output_node: false },
    VAEDecode: { input: { required: winputs([['samples', T('*')], ['vae', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    VAEDecodeAudio: { input: { required: winputs([['samples', T('*')], ['vae', T('*')]]) }, output: ['*'], output_name: ['out'], output_node: false },
    VAELoader: { input: { required: winputs([['vae_name', S]]) }, output: ['*'], output_name: ['out'], output_node: false },
    SaveVideo: { input: { required: winputs([['filename_prefix', S], ['format', S], ['format.codec', S], ['codec', S], ['video', T('*')]]) }, output: [], output_name: [], output_node: true },
    PreviewAny: { input: { required: winputs([['source', T('*')]]) }, output: ['STRING'], output_name: ['STRING'], output_node: true },
    PrimitiveStringMultiline: { input: { required: winputs([['value', S]]) }, output: ['STRING'], output_name: ['STRING'] },
    PrimitiveBoolean: { input: { required: winputs([['value', B]]) }, output: ['BOOLEAN'], output_name: ['BOOLEAN'] },
    PrimitiveFloat: { input: { required: winputs([['value', I]]) }, output: ['FLOAT'], output_name: ['FLOAT'] },
    ComfySwitchNode: { input: { required: winputs([['switch', B]]), optional: winputs([['on_false', T('*')], ['on_true', T('*')]]) }, output: ['*'], output_name: ['output'] },
    ResolutionSelector: { input: { required: winputs([['aspect_ratio', S], ['megapixels', F], ['multiple', I]]) }, output: ['INT', 'INT'], output_name: ['width', 'height'] },
    ImageBatch: { input: { required: winputs([['image1', T('IMAGE')], ['image2', T('IMAGE')]]) }, output: ['IMAGE'], output_name: ['IMAGE'] },
    SeedNode: { input: { required: winputs([['seed', I]]) }, output: ['INT'], output_name: ['INT'] },

    // ---- sampling ----
    SamplerLCM: { input: { required: winputs([['cfg_scale', F], ['eta', F], ['s_noise', F]]) }, output: ['SAMPLER'], output_name: ['SAMPLER'] },
    CFGGuider: { input: { required: winputs([['model', T('MODEL')], ['positive', T('CONDITIONING')], ['negative', T('CONDITIONING')], ['cfg', F]]) }, output: ['GUIDER'], output_name: ['GUIDER'] },
    VAEDecodeTiled: { input: { required: winputs([['samples', T('LATENT')], ['vae', T('VAE')], ['tile_size', I], ['overlap', I], ['temporal_size', I], ['temporal_overlap', I]]) }, output: ['IMAGE'], output_name: ['IMAGE'] },
    ConditioningZeroOut: { input: { required: winputs([['conditioning', T('CONDITIONING')]]) }, output: ['CONDITIONING'], output_name: ['CONDITIONING'] },

    // ---- H3 ----
    MiniMaxH3ImageToVideo: {
      input: {
        required: winputs([['clip', T('CLIP')], ['vae', T('VAE')], ['prompt', S], ['width', I], ['height', I], ['length', I]]),
        optional: winputs([['first_frame', T('IMAGE')], ['last_frame', T('IMAGE')]]),
      },
      output: ['CONDITIONING', 'LATENT'], output_name: ['positive', 'LATENT'],
    },
    MiniMaxH3ReferenceToVideo: {
      input: {
        required: winputs([['clip', T('CLIP')], ['vae', T('VAE')], ['audio_vae', T('VAE')], ['prompt', S], ['width', I], ['height', I], ['length', I], ['ref_image_size', S]]),
        optional: winputs([
          ['ref_images.ref_image_0', T('IMAGE')], ['ref_images.ref_image_1', T('IMAGE')], ['ref_images.ref_image_2', T('IMAGE')],
          ['ref_videos.ref_video_0', T('IMAGE')], ['ref_video_audios.ref_video_audio_0', T('AUDIO')],
          ['ref_audios.ref_audio_0', T('AUDIO')], ['ref_audios.ref_audio_1', T('AUDIO')],
        ]),
      },
      output: ['CONDITIONING', 'LATENT'], output_name: ['positive', 'LATENT'],
    },
    MiniMaxH3ImageConditioning: {
      input: {
        required: winputs([['clip', T('CLIP')], ['vae', T('VAE')], ['prompt', S], ['width', I], ['height', I]]),
        optional: winputs(Array.from({ length: 10 }, (_, i) => [`images.image_${i + 1}`, T('IMAGE')] as [string, unknown])),
      },
      output: ['CONDITIONING', 'LATENT'], output_name: ['positive', 'LATENT'],
    },
    MiniMaxH3RefModsLoader: { input: { required: winputs(loaderSpecs) }, output: ['H3_REF_MODS'], output_name: ['mods'] },
    MiniMaxH3RefModApply: {
      input: {
        required: winputs([
          ['mods', T('H3_REF_MODS')],
          ['override', B],
          ['retention', F],
          ['curve_direction', COMBO(['constant', 'linear', 'shuffle'])],
          ['scramble_seed', I],
          ['curve_shape', COMBO(['linear', 'constant'])],
          ['curve_value', F],
          ['graph_preset', COMBO(['(none)', 'a'])],
          ['scramble_mode', COMBO(['shuffle', 'none'])],
          ['scramble_keep', F],
          ['max_total_tokens', I],
          ['save_preset_as', S],
        ]),
        optional: winputs([['conditioning', T('CONDITIONING')]]),
      },
      output: ['CONDITIONING'], output_name: ['conditioning'],
    },
    MiniMaxH3RefModExtract: {
      input: { required: extractRequired, optional: extractOptional },
      output: ['H3_REF_MODS', 'STRING'], output_name: ['mods', 'details'], output_node: false,
    },
    MiniMaxH3RefModSave: {
      input: { required: winputs([['filename_prefix', S], ['subfolder', S], ['mods', T('H3_REF_MODS')]]) },
      output: ['H3_REF_MODS', 'STRING'], output_name: ['mods', 'saved_paths'], output_node: true,
    },
    MiniMaxH3SigmaShift: {
      input: { required: winputs([['model', T('MODEL')], ['shift', F]]) },
      output: ['MODEL'], output_name: ['MODEL'],
    },
    MMH3LatentUpscaleWithModelParams: {
      input: { required: winputs([['model_name', COMBO(['minimax_h3_latent_upscaler_3d_fp16.safetensors'])], ['width', I], ['height', I], ['device', COMBO(['cuda', 'cpu'])], ['dtype', COMBO(['fp16', 'bf16'])], ['tiled', B]]) },
      output: ['H3_UPSCALE_PARAM'], output_name: ['latent_upscale_param'],
    },
    MMH3UltimateUpscale: {
      input: {
        required: winputs([
          ['model', T('MODEL')], ['conditioning', T('CONDITIONING')], ['latent', T('LATENT')], ['noise', T('NOISE')],
          ['sampler', T('SAMPLER')], ['sigmas', T('SIGMAS')], ['latent_upscale_param', T('H3_UPSCALE_PARAM')],
          ['temporal_split_param', T('H3_TEMPORAL_PARAM')], ['spatial_split_param', T('H3_SPATIAL_PARAM')], ['cfg', F],
        ]),
        optional: winputs([['negative', T('CONDITIONING')], ['fun_control_param', T('H3_FUN_CONTROL_PARAM')], ['inpaint_param', T('H3_INPAINT_PARAM')]]),
      },
      output: ['LATENT', 'DICT', 'DICT'], output_name: ['latent', 'segments_info', 'tiles_info'],
    },
    PixaromaH3AudioSync: {
      input: { required: winputs([['model', T('MODEL')], ['latent', T('LATENT')], ['audio_vae', T('VAE')], ['track', T('AUDIO')], ['note', S]]) },
      output: ['MODEL', 'LATENT'], output_name: ['model', 'latent'],
    },
    // muted chain trong workflow ảnh (vẫn khai để object_info đầy đủ)
    TextGenerateV2: { input: { required: winputs([['clip', T('CLIP')], ['prompt', S]]) }, output: ['STRING'], output_name: ['STRING'] },
    StringReplace: { input: { required: winputs([['string', S], ['find', S], ['replace', S]]) }, output: ['STRING'], output_name: ['STRING'] },
    JsonExtractString: { input: { required: winputs([['json_string', S], ['key', S]]) }, output: ['STRING'], output_name: ['STRING'] },
    StringConcatenate: { input: { required: winputs([['string_a', S], ['string_b', S]]) }, output: ['STRING'], output_name: ['STRING'] },
  }
}
