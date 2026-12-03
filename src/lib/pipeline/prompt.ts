import type { ProjectParams, Shot } from './types'

export function buildH3Prompt(shot: Shot, params: ProjectParams): string {
  const parts: string[] = []
  parts.push(
    `integrated_multimodal_description: [Shot 1] Photorealistic cinematic shot. Camera: ${shot.camera ?? 'static camera'}. Lens: ${shot.lens ?? '50mm'}. Lighting: ${shot.lighting ?? 'natural light'}. Composition: ${shot.composition ?? ''}. Action axis: ${shot.actionAxis ?? ''}.`
  )
  parts.push(`Action: <Subject 1> ${shot.action ?? ''}`)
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
