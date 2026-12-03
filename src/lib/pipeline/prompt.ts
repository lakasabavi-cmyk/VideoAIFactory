import type { ProjectParams, Shot } from './types'

const SHOT_SIZE_EN: Record<Shot['shotSize'], string> = {
  can_mat: 'close-up of the face',
  can_nguc: 'medium close-up from the chest up',
  ban_than: 'medium shot from the waist up',
  toan_than: 'full body shot, head to shoes in frame',
  toan_canh: 'wide establishing shot',
}

/**
 * Dựng prompt H3 từ sáu trường + hành động. Nhận diện nằm trong RefMod:
 * prompt chỉ có tag <Subject 1> + vị trí + cảnh/hành động, không tả
 * mặt/tóc/nốt ruồi/trang phục của nhân vật.
 */
export function buildH3Prompt(shot: Shot, params: ProjectParams): string {
  const parts: string[] = []
  parts.push(
    `integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot, ${SHOT_SIZE_EN[shot.shotSize]}, ${shot.framingAngles}.`
  )
  parts.push(`Camera: ${shot.cameraMovements}.`)
  parts.push(
    `Lens ${shot.compositionLens.focalMm}mm at ${shot.compositionLens.aperture}; composition: ${shot.compositionLens.composition}.`
  )
  parts.push(`Lighting and color: ${shot.lightingColor}.`)
  parts.push(`Blocking: <Subject 1> ${shot.blocking}.`)
  parts.push(
    `Action axis: ${shot.actionAxis.axis}; camera on ${shot.actionAxis.cameraSide}; subject moves ${shot.actionAxis.movementDirection}; eyeline ${shot.actionAxis.eyeline}.`
  )
  parts.push(`Action: ${shot.action}`)
  parts.push(`First frame: ${shot.firstFrame}`)
  parts.push(`Last frame: ${shot.lastFrame}`)
  if (params.audioMode === 'thoai' && shot.dialogue) {
    parts.push(
      `${shot.dialogue.speaker} says in Vietnamese, clearly lip-synced: "${shot.dialogue.line}"`
    )
  }
  parts.push(
    'Smooth steady motion, no sudden gestures, no scene change inside the shot, no camera shake, no distortion.'
  )
  return parts.join(' ')
}
