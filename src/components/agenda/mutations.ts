'use client'

import type { AgendaBlock } from '@/types'

export const PLAN_TIME_CHANGED = 'planomy:plan-time-changed'

export type PlanTimeChangeOrigin = 'agenda' | 'calendar' | 'home'
export type PlanTimeMutation = {
  action: 'upsert' | 'remove'
  block?: AgendaBlock
  blockId?: string
  taskId: string
  phase?: 'optimistic' | 'committed' | 'rollback'
}

export function notifyPlanTimeChanged(origin: PlanTimeChangeOrigin, mutation?: PlanTimeMutation) {
  window.dispatchEvent(new CustomEvent(PLAN_TIME_CHANGED, { detail: { origin, ...mutation } }))
}

export function planTimeChangeOrigin(event: Event) {
  return event instanceof CustomEvent
    ? (event.detail?.origin as PlanTimeChangeOrigin | undefined)
    : undefined
}

export function planTimeMutationFromEvent(event: Event): (PlanTimeMutation & { origin?: PlanTimeChangeOrigin }) | null {
  if (!(event instanceof CustomEvent)) return null
  const detail = event.detail as Partial<PlanTimeMutation> & { origin?: PlanTimeChangeOrigin } | undefined
  if (!detail || (detail.action !== 'upsert' && detail.action !== 'remove') || typeof detail.taskId !== 'string') return null
  if (detail.action === 'upsert' && !detail.block) return null
  return detail as PlanTimeMutation & { origin?: PlanTimeChangeOrigin }
}
