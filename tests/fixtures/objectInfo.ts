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
  const loaderSpecs: [string, unknown][] = LOADER_WIDGETS.map((v, i) => {
    if (i === 0) return ['show_info', COMBO(refmodOptions)]
    if (i === 1) return ['mod_1', COMBO(refmodOptions)]
    if (typeof v === 'string') return [`w_${i}`, S]
    if (typeof v === 'boolean') return [`w_${i}`, B]
    return [`w_${i}`, F]
  })

  const extractOptional: Spec = opts.extractSingleImage
    ? { image: T('IMAGE') }
    : { image_1: T('IMAGE'), image_2: T('IMAGE'), image_3: T('IMAGE'), image_4: T('IMAGE'), image_5: T('IMAGE'), image_6: T('IMAGE'), image_7: T('IMAGE'), image_8: T('IMAGE') }

  return {
    // ---- loaders / primitive ----
    UNETLoader: { input: { required: winputs([['unet_name', COMBO(['10Eros_Max_h3_TURBO-hybrid_beta3_int8_convrot_skip_edges.safetensors', 'minimax_h3_image_pruned_int8_convrot.safetensors'])], ['weight_dtype', COMBO(['default', 'fp8_e4m3fn'])]]) }, output: ['MODEL'], output_name: ['MODEL'] },
    CLIPLoader: { input: { required: winputs([['clip_name', COMBO(['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'])], ['type', COMBO(['minimax', 'stable_diffusion'])], ['device', COMBO(['default', 'cpu'])]]) }, output: ['CLIP'], output_name: ['CLIP'] },
    VAELoader: { input: { required: winputs([['vae_name', COMBO(['minimax_h3_video_vae_fp16.safetensors', 'minimax_h3_audio_vae_fp16.safetensors', 'minimax_h3_image_vae_fp16.safetensors'])]]) }, output: ['VAE'], output_name: ['VAE'] },
    LoadImageOutput: {
      input: { required: winputs([['image', COMBO(['a.png'])], ['upload', ['BOOLEAN', {}]]]) },
      output: ['IMAGE', 'MASK'], output_name: ['IMAGE', 'MASK'],
    },
    LoadImage: { input: { required: winputs([['image', COMBO(['mock-input.png'])]]) }, output: ['IMAGE', 'MASK'], output_name: ['IMAGE', 'MASK'] },
    LoadAudio: { input: { required: winputs([['audio', COMBO(['mock-audio.mp3'])]]) }, output: ['AUDIO'], output_name: ['AUDIO'] },
    SaveImage: { input: { required: winputs([['images', T('IMAGE')], ['filename_prefix', S]]) }, output: [], output_name: [], output_node: true },
    SaveVideo: { input: { required: winputs([['video', T('VIDEO')], ['filename_prefix', S], ['format', COMBO(['auto', 'mp4'])], ['codec', COMBO(['auto', 'h264'])], ['quality', COMBO(['auto', 'high'])]]) }, output: [], output_name: [], output_node: true },
    PreviewAny: { input: { required: winputs([['source', T('*')]]) }, output: ['STRING'], output_name: ['STRING'], output_node: true },
    PrimitiveStringMultiline: { input: { required: winputs([['value', S]]) }, output: ['STRING'], output_name: ['STRING'] },
    PrimitiveBoolean: { input: { required: winputs([['value', B]]) }, output: ['BOOLEAN'], output_name: ['BOOLEAN'] },
    PrimitiveFloat: { input: { required: winputs([['value', F]]) }, output: ['FLOAT'], output_name: ['FLOAT'] },
    ComfySwitchNode: { input: { required: winputs([['switch', B]]), optional: winputs([['on_false', T('*')], ['on_true', T('*')]]) }, output: ['*'], output_name: ['output'] },
    ComfyMathExpression: { input: { required: winputs([['expression', S]]), optional: winputs([['values.a', ['FLOAT,INT,BOOLEAN', {}]], ['values.b', ['FLOAT,INT,BOOLEAN', {}]]]) }, output: ['FLOAT', 'INT', 'BOOLEAN'], output_name: ['FLOAT', 'INT', 'BOOLEAN'] },
    ResolutionSelector: { input: { required: winputs([['aspect_ratio', COMBO(['1:1 (Square)', '3:4 (Portrait Standard)', '4:3 (Landscape Standard)', '9:16 (Portrait Widescreen)', '16:9 (Widescreen)', '4:5 (Portrait)', '5:4 (Landscape)'])], ['megapixels', F], ['multiple', I]]) }, output: ['INT', 'INT'], output_name: ['width', 'height'] },
    ImageBatch: { input: { required: winputs([['image1', T('IMAGE')], ['image2', T('IMAGE')]]) }, output: ['IMAGE'], output_name: ['IMAGE'] },
    RandomNoise: { input: { required: winputs([['noise_seed', I]]) }, output: ['NOISE'], output_name: ['NOISE'] },
    SeedNode: { input: { required: winputs([['seed', I]]) }, output: ['INT'], output_name: ['INT'] },

    // ---- sampling ----
    KSamplerSelect: { input: { required: winputs([['sampler_name', COMBO(['euler', 'er_sde'])]]) }, output: ['SAMPLER'], output_name: ['SAMPLER'] },
    BasicScheduler: { input: { required: winputs([['model', T('MODEL')], ['scheduler', COMBO(['simple', 'normal'])], ['steps', I], ['denoise', F]]) }, output: ['SIGMAS'], output_name: ['SIGMAS'] },
    SamplerLCM: { input: { required: winputs([['cfg_scale', F], ['eta', F], ['s_noise', F]]) }, output: ['SAMPLER'], output_name: ['SAMPLER'] },
    BasicGuider: { input: { required: winputs([['model', T('MODEL')], ['conditioning', T('CONDITIONING')]]) }, output: ['GUIDER'], output_name: ['GUIDER'] },
    CFGGuider: { input: { required: winputs([['model', T('MODEL')], ['positive', T('CONDITIONING')], ['negative', T('CONDITIONING')], ['cfg', F]]) }, output: ['GUIDER'], output_name: ['GUIDER'] },
    SamplerCustomAdvanced: { input: { required: winputs([['noise', T('NOISE')], ['guider', T('GUIDER')], ['sampler', T('SAMPLER')], ['sigmas', T('SIGMAS')], ['latent_image', T('LATENT')]]) }, output: ['LATENT', 'LATENT'], output_name: ['output', 'denoised_output'] },
    VAEDecode: { input: { required: winputs([['samples', T('LATENT')], ['vae', T('VAE')]]) }, output: ['IMAGE'], output_name: ['IMAGE'] },
    VAEDecodeAudio: { input: { required: winputs([['samples', T('LATENT')], ['vae', T('VAE')]]) }, output: ['AUDIO'], output_name: ['AUDIO'] },
    VAEDecodeTiled: { input: { required: winputs([['samples', T('LATENT')], ['vae', T('VAE')], ['tile_size', I], ['overlap', I], ['temporal_size', I], ['temporal_overlap', I]]) }, output: ['IMAGE'], output_name: ['IMAGE'] },
    ConditioningZeroOut: { input: { required: winputs([['conditioning', T('CONDITIONING')]]) }, output: ['CONDITIONING'], output_name: ['CONDITIONING'] },
    ModelAttentionBackend: { input: { required: winputs([['model', T('MODEL')], ['backend', COMBO(['comfy kitchen attention', 'sdpa'])]]) }, output: ['MODEL'], output_name: ['model'] },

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
        required: winputs([['clip', T('CLIP')], ['vae', T('VAE')], ['audio_vae', T('VAE')], ['prompt', S], ['width', I], ['height', I], ['length', I], ['ref_resize', COMBO(['match', 'keep'])]]),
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
          ['conditioning', T('CONDITIONING')],
          ['mods', T('H3_REF_MODS')],
          ['enabled', B],
          ['strength', F],
          ['graph_preset', COMBO(['constant', 'linear', 'shuffle'])],
          ['seed', I],
          ['control_after_generate', COMBO(['fixed', 'randomize'])],
          ['curve', COMBO(['linear', 'constant'])],
          ['curve_value', F],
          ['w_7', COMBO(['(none)', 'a'])],
          ['w_8', COMBO(['shuffle', 'none'])],
          ['w_9', F],
          ['w_10', I],
          ['w_11', S],
        ]),
      },
      output: ['CONDITIONING'], output_name: ['conditioning'],
    },
    MiniMaxH3RefModExtract: {
      input: { required: winputs([['name', S]]), optional: extractOptional },
      output: ['H3_REF_MODS', 'STRING'], output_name: ['mods', 'file'], output_node: true,
    },
    MiniMaxH3RefModSave: {
      input: { required: winputs([['filename_prefix', S], ['subfolder', S], ['mods', T('H3_REF_MODS')]]) },
      output: [], output_name: [], output_node: true,
    },
    MiniMaxH3NativeAudioLock: {
      input: { required: winputs([['model', T('MODEL')], ['av_latent', T('LATENT')], ['audio_vae', T('VAE')], ['audio', T('AUDIO')]]) },
      output: ['MODEL', 'LATENT'], output_name: ['model', 'av_latent'],
    },
    MiniMaxH3SigmaShift: {
      input: { required: winputs([['model', T('MODEL')], ['shift', F]]) },
      output: ['MODEL'], output_name: ['MODEL'],
    },
    MMH3LatentUpscaleWithModelParams: {
      input: { required: winputs([['model_name', COMBO(['minimax_h3_latent_upscaler_3d_fp16.safetensors'])], ['width', I], ['height', I], ['device', COMBO(['cuda', 'cpu'])], ['dtype', COMBO(['fp16', 'bf16'])], ['tiled', B]]) },
      output: ['H3_UPSCALE_PARAM'], output_name: ['latent_upscale_param'],
    },
    MMH3TemporalSplitParams: {
      input: { required: winputs([['chunk_length', I], ['temporal_overlap', I], ['anchor_strength', F]]) },
      output: ['H3_TEMPORAL_PARAM'], output_name: ['temporal_split_param'],
    },
    MMH3SpatialSplitParams: {
      input: { required: winputs(genWidgets('w_', SPATIAL_WIDGETS).map(([n, s], i) => {
        const names = ['tile_width', 'tile_height', 'size_mode', 'spatial_w_overlap', 'spatial_h_overlap', 'fade_width', 'fade_height', 'overlap_mode', 'overlap_blend', 'w_9', 'w_10', 'min_tile_size']
        return [i < names.length ? names[i] : n, s] as [string, unknown]
      })) },
      output: ['H3_SPATIAL_PARAM', 'INT', 'INT'], output_name: ['spatial_split_param', 'tile_width', 'tile_height'],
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
    H3FaceTrackCrop: {
      input: { required: winputs([['images', T('IMAGE')], ['identity_reference', T('IMAGE')], ...genWidgets('w_', TRACK_WIDGETS)]) },
      output: ['IMAGE', 'H3FACEXFORM', 'IMAGE', 'STRING', 'INT', 'INT', 'INT'],
      output_name: ['crops', 'transform', 'preview', 'report', 'canvas_w', 'canvas_h', 'frame_count'],
    },
    H3InjectVideoLatent: {
      input: { required: winputs([['av_latent', T('LATENT')], ['images', T('IMAGE')], ['vae', T('VAE')]]) },
      output: ['LATENT'], output_name: ['av_latent'],
    },
    H3PerFrameDenoise: {
      input: { required: winputs([['model', T('MODEL')], ['av_latent', T('LATENT')], ['transform', T('H3FACEXFORM')], ['strength', F], ['min_denoise', F], ['mode', COMBO(['absolute_px', 'relative'])], ['px_a', I], ['px_b', I], ['passes', I], ['radius', I]]) },
      output: ['LATENT', 'STRING', 'MODEL'], output_name: ['av_latent', 'report', 'model'],
    },
    H3FaceStitch: {
      input: { required: winputs([['base_images', T('IMAGE')], ['refined_crops', T('IMAGE')], ['transform', T('H3FACEXFORM')], ...genWidgets('w_', [1, 1, 1, 1, 1, 1, 1])]), optional: winputs([['masks', T('IMAGE')]]) },
      output: ['IMAGE', 'STRING'], output_name: ['images', 'report'],
    },
    CreateVideo: {
      input: {
        required: winputs([['images', T('IMAGE')], ['fps', F], ['bit_depth', COMBO(['auto', '8', '10'])], ['color_space', COMBO(['sRGB', 'BT709'])], ['chroma_subsampling', COMBO(['auto', 'none'])], ['codec', COMBO(['auto', 'none', 'h264'])]]),
        optional: winputs([['audio', T('AUDIO')]]),
      },
      output: ['VIDEO'], output_name: ['VIDEO'],
    },
    GetVideoComponents: {
      input: { required: winputs([['video', T('VIDEO')]]) },
      output: ['IMAGE', 'AUDIO', 'FLOAT', 'INT', 'STRING'], output_name: ['images', 'audio', 'fps', 'bit_depth', 'color_space'],
    },
    // muted chain trong workflow ảnh (vẫn khai để object_info đầy đủ)
    TextGenerateV2: { input: { required: winputs([['clip', T('CLIP')], ['prompt', S]]) }, output: ['STRING'], output_name: ['STRING'] },
    StringReplace: { input: { required: winputs([['string', S], ['find', S], ['replace', S]]) }, output: ['STRING'], output_name: ['STRING'] },
    JsonExtractString: { input: { required: winputs([['json_string', S], ['key', S]]) }, output: ['STRING'], output_name: ['STRING'] },
    StringConcatenate: { input: { required: winputs([['string_a', S], ['string_b', S]]) }, output: ['STRING'], output_name: ['STRING'] },
  }
}
