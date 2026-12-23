// model-runway says where a limit stands now. The charts, the recent surge and the earlier weeks
// need where it stood before, so each reading is kept here.
import { DAY_MS, HOUR_MS, type Limit } from './report'

type Point = [at: number, pct: number]
export type Past = {
  resets: number
  pct: number
  peak: number
  at: number
  /** The last 90 minutes, for the recent surge. */
  samples: Point[]
  /** The window so far: every change, and a point an hour without one. */
  trail: Point[]
  /** When the provider set the limit back inside its window. */
  restarts: Point[]
  /** Windows that are over, the oldest first. */
  earlier: { resets: number; peak: number }[]
}
export type History = { v: 1; windows: Record<string, Past> }

export const emptyHistory = (): History => ({ v: 1, windows: {} })

/** Providers round a reset differently from one reading to the next. */
const JITTER_MS = 3 * HOUR_MS
/** A smaller fall is rounding. */
const RESTART_POINTS = 3
const SAMPLES_MS = 90 * 60_000
const EARLIER_MOST = 12
const FORGET_MS = 90 * DAY_MS

export function record(history: History, limits: Limit[], now: number): History {
  const windows: Record<string, Past> = {}
  for (const [id, past] of Object.entries(history.windows)) if (now - past.at < FORGET_MS) windows[id] = past
  for (const limit of limits) {
    if (limit.resets === null || limit.windowMs < DAY_MS) continue
    windows[limit.id] = next(windows[limit.id], limit.resets, limit.pct, limit.at)
  }
  return { v: 1, windows }
}

function next(past: Past | undefined, resets: number, pct: number, at: number): Past {
  const first = { resets, pct, peak: pct, at, samples: [[at, pct]] as Point[], trail: [[at, pct]] as Point[], restarts: [] }
  if (!past) return { ...first, earlier: [] }
  if (at <= past.at) return past
  if (Math.abs(resets - past.resets) > JITTER_MS) {
    // Some windows open with the first use, so their reset moves with the clock until then. Those never were a window.
    const over = past.peak >= 1 ? [{ resets: past.resets, peak: past.peak }] : []
    return { ...first, earlier: [...past.earlier, ...over].slice(-EARLIER_MOST) }
  }
  const restarted = pct <= past.pct - RESTART_POINTS
  const samples = restarted ? [] : past.samples.filter(([time]) => at - time <= SAMPLES_MS)
  const last = past.trail[past.trail.length - 1]
  const news = !last || last[1] !== pct || at - last[0] >= HOUR_MS
  return {
    resets, pct, peak: Math.max(past.peak, pct), at,
    samples: [...samples, [at, pct]],
    trail: news ? [...past.trail, [at, pct]] : past.trail,
    restarts: restarted ? [...past.restarts, [at, pct]] : past.restarts,
    earlier: past.earlier
  }
}

/** A saved history, without whatever in it is not one. */
export function readHistory(value: unknown): History {
  const saved = value as History | null
  if (saved?.v !== 1 || !saved.windows || typeof saved.windows !== 'object') return emptyHistory()
  const windows = Object.entries(saved.windows).filter(([, past]) => past
    && [past.resets, past.pct, past.peak, past.at].every(Number.isFinite)
    && [past.samples, past.trail, past.restarts, past.earlier].every(Array.isArray))
  return { v: 1, windows: Object.fromEntries(windows) }
}
