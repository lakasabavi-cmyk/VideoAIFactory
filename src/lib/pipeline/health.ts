import type { HealthRules } from './types'

export type HealthDecision =
  | { action: 'run' }
  | { action: 'rest'; reason: string; untilBelowC: number; minRestSec: number }
  | { action: 'finish_current_then_rest'; reason: string; untilBelowC: number }
  | { action: 'interrupt_now'; reason: string; untilBelowC: number }
  | { action: 'stop_session'; reason: string }

export interface HealthInput {
  /** Nhiệt GPU hiện tại (°C); null khi không đọc được. */
  tempC: number | null
  /** Giây GPU-busy liên tục từ lần nghỉ gần nhất. */
  continuousBusySec: number
  /** Giây GPU-busy tích lũy trong phiên. */
  sessionBusySec: number
  /** Đang có shot chạy hay đang ở ranh giới giữa hai shot/batch. */
  phase: 'mid_shot' | 'between_shots' | 'between_batches'
  /** Giây đã nghỉ trong đợt nghỉ hiện tại (0 nếu chưa nghỉ). */
  restingSec: number
}

/**
 * State machine rule sức khỏe máy (thuần, test được).
 * Thứ tự ưu tiên: ngân sách phiên -> ngưỡng cứng -> ngưỡng mềm -> nghỉ giữa batch.
 */
export function decideHealth(input: HealthInput, rules: HealthRules): HealthDecision {
  const sessionBudgetSec = rules.sessionBudgetHours * 3600
  if (input.sessionBusySec >= sessionBudgetSec) {
    return input.phase === 'mid_shot'
      ? { action: 'finish_current_then_rest', reason: 'Hết ngân sách phiên, kết thúc shot hiện tại rồi dừng êm.', untilBelowC: rules.resumeBelowC }
      : { action: 'stop_session', reason: 'Hết ngân sách GPU của phiên, dừng êm và lưu trạng thái.' }
  }

  if (input.tempC !== null && input.tempC >= rules.hardStopC) {
    return {
      action: 'interrupt_now',
      reason: `Nhiệt GPU ${input.tempC}°C chạm ngưỡng cứng ${rules.hardStopC}°C, ngắt job và nghỉ làm mát.`,
      untilBelowC: rules.resumeBelowC,
    }
  }

  if (input.tempC !== null && input.tempC >= rules.softPauseC) {
    return input.phase === 'mid_shot'
      ? {
          action: 'finish_current_then_rest',
          reason: `Nhiệt GPU ${input.tempC}°C chạm ngưỡng mềm ${rules.softPauseC}°C, kết thúc shot hiện tại rồi nghỉ.`,
          untilBelowC: rules.resumeBelowC,
        }
      : {
          action: 'rest',
          reason: `Nhiệt GPU ${input.tempC}°C chạm ngưỡng mềm ${rules.softPauseC}°C, nghỉ làm mát.`,
          untilBelowC: rules.resumeBelowC,
          minRestSec: 0,
        }
  }

  const continuousLimitSec = rules.maxContinuousMinutes * 60
  if (input.phase === 'between_batches' || input.continuousBusySec >= continuousLimitSec) {
    const minRestSec = rules.batchRestMinMinutes * 60
    const tempOk = input.tempC === null || input.tempC < rules.resumeBelowC
    if (input.restingSec < minRestSec || !tempOk) {
      return {
        action: 'rest',
        reason:
          input.tempC === null
            ? 'Nghỉ giữa batch theo thời gian (không đọc được nhiệt GPU).'
            : `Nghỉ giữa batch đến khi GPU dưới ${rules.resumeBelowC}°C.`,
        untilBelowC: rules.resumeBelowC,
        minRestSec,
      }
    }
  }

  return { action: 'run' }
}
