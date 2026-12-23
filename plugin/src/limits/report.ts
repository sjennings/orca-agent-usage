// model-runway's report as a flat list of limits. Percentages are the part used.
export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS
export const WEEK_MS = 7 * DAY_MS

export type Kind = 'week' | 'month' | 'short'

export type Limit = {
  /** `<provider>/<window id>`. */
  id: string
  provider: string
  /** Limits a person thinks of as one subscription, such as `claude`, `claude:fable` and `agy:gemini`. */
  subscription: string
  /** The subscription's name: "Claude", "Fable", "Gemini". */
  name: string
  /** The limit's own name: "Claude week", "Z.AI 5 hours". */
  label: string
  kind: Kind
  windowMs: number
  /** Both null for a window that opens with the first use. */
  start: number | null
  resets: number | null
  pct: number
  /** When the provider was read. */
  at: number
  /** The subscription's limit with the longest say: its week, else its month, else its longest window. */
  main: boolean
  /** For a limit on one of the provider's models: what that model's name contains. */
  model?: string
}

/** A provider without a limit to draw, and why. */
export type Silent = { provider: string; name: string; reason: string }
export type Report = { at: number; limits: Limit[]; silent: Silent[] }

type Json = Record<string, unknown>
const object = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(object) : [])
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const time = (v: unknown): number | null => {
  const ms = Date.parse(text(v))
  return Number.isFinite(ms) ? ms : null
}

export function parseReport(value: unknown): Report {
  const report = object(value)
  if (!Array.isArray(report.providers)) throw new Error('model-runway answered without a list of providers.')
  const at = time(report.generatedAt) ?? Date.now()
  const limits: Limit[] = []
  const silent: Silent[] = []
  for (const provider of list(report.providers)) {
    const id = text(provider.provider)
    if (!id) continue
    const name = text(provider.label) || capitalized(id)
    const state = object(provider.state)
    const read = Math.min(at, time(state.refreshedAt) ?? at)
    const usable = state.status === undefined || state.status === 'fresh' || state.status === 'stale'
    const own = usable ? list(provider.windows).flatMap((window) => limitOf(id, name, window, read) ?? []) : []
    if (own.length) limits.push(...withMain(own))
    else silent.push({ provider: id, name, reason: reasonOf(provider, usable) })
  }
  return { at, limits, silent }
}

function reasonOf(provider: Json, usable: boolean): string {
  const state = object(provider.state)
  if (!usable) return text(state.message) || text(state.error) || text(state.reason) || `Not read: ${text(state.status) || 'unknown'}`
  const credits = object(provider.credits)
  const left = number(credits.remaining)
  if (left === null) return 'Reports no limits'
  return text(credits.unit) === 'usd' ? `Pay as you go, $${left.toFixed(2)} left` : `${left} ${text(credits.unit) || 'credits'} left`
}

function limitOf(provider: string, providerName: string, window: Json, at: number): Limit | null {
  const id = text(window.id)
  // A share of another window is part of that one, not a limit of its own.
  if (!id || window.shareOf) return null
  const left = number(window.percentRemaining)
  const pct = number(window.percentUsed) ?? (left === null ? null : 100 - left)
  if (pct === null) return null
  const resets = time(window.resetsAt)
  const length = lengthOf(window, resets)
  if (!length) return null
  const { subscription, name, model } = subscriptionOf(provider, providerName, id)
  return {
    id: `${provider}/${id}`, provider, subscription, name, label: `${name} ${length.word}`,
    kind: length.kind, windowMs: length.ms, start: resets === null ? null : resets - length.ms, resets,
    pct: Math.max(0, Math.min(100, pct)), at, main: false, ...(model ? { model } : {})
  }
}

/** Antigravity meters two pools of models, Z.AI its tools and its models, and Claude some models on their own. */
function subscriptionOf(provider: string, name: string, id: string): { subscription: string; name: string; model?: string } {
  if (provider === 'agy') {
    const pool = /^(.+?)_(?:\d+h|weekly|daily|monthly)$/.exec(id)?.[1]
    if (pool === 'gemini') return { subscription: 'agy:gemini', name: 'Gemini' }
    if (pool === 'claude_gpt') return { subscription: 'agy:claude_gpt', name: `${name} Claude/GPT` }
    if (pool) return { subscription: `agy:${pool}`, name: `${name} ${capitalized(pool)}` }
  }
  if (id.startsWith('mcp')) return { subscription: `${provider}:mcp`, name: `${name} MCP` }
  const model = /^model:([^:]+)/.exec(id)?.[1]
  if (model && model !== 'general') {
    // The provider's name is dropped only where the model's is known without it.
    return { subscription: `${provider}:${model}`, name: provider === 'claude' ? capitalized(model) : `${name} ${capitalized(model)}`, model }
  }
  return { subscription: provider, name }
}

function lengthOf(window: Json, resets: number | null): { kind: Kind; ms: number; word: string } | null {
  const words = `${text(window.id)} ${text(window.label)}`.toLowerCase().replaceAll('_', ' ')
  const starts = time(window.startsAt)
  const seconds = number(window.windowSeconds)
  if (window.kind === 'monthly' || (!seconds && /\bmonth/.test(words))) {
    const from = starts ?? (resets === null ? null : monthBefore(resets))
    return { kind: 'month', ms: from !== null && resets !== null && resets > from ? resets - from : 30 * DAY_MS, word: 'month' }
  }
  const hours = /(\d+)\s*-?\s*h(?:ours?)?\b/.exec(words)
  const days = /(\d+)\s*-?\s*d(?:ays?)?\b/.exec(words)
  const ms = seconds ? seconds * 1000
    : starts !== null && resets !== null && resets > starts ? resets - starts
    : hours ? Number(hours[1]) * HOUR_MS
    : days ? Number(days[1]) * DAY_MS
    : window.kind === 'weekly' || /\bweek/.test(words) ? WEEK_MS
    : window.kind === 'session' ? 5 * HOUR_MS
    : null
  if (!ms) return null
  if (Math.abs(ms - WEEK_MS) < HOUR_MS) return { kind: 'week', ms: WEEK_MS, word: 'week' }
  if (ms > 27 * DAY_MS) return { kind: 'month', ms, word: 'month' }
  if (ms >= DAY_MS) return { kind: 'short', ms, word: count(Math.round(ms / DAY_MS), 'day') }
  return { kind: 'short', ms, word: count(Math.round(ms / HOUR_MS * 10) / 10, 'hour') }
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The same day a calendar month earlier, or that month's last day. */
function monthBefore(ms: number): number {
  const date = new Date(ms)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() - 1)
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(day, last))
  return date.getTime()
}

const RANK: Record<Kind, number> = { week: 0, month: 1, short: 2 }

/** Each subscription's limits together, its main one first. */
function withMain(limits: Limit[]): Limit[] {
  const groups = new Map<string, Limit[]>()
  for (const limit of limits) groups.set(limit.subscription, [...(groups.get(limit.subscription) ?? []), limit])
  return [...groups.values()].flatMap((group) => group
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.windowMs - a.windowMs)
    .map((limit, i) => ({ ...limit, main: i === 0 })))
}

const capitalized = (id: string) => id.replace(/(^|[-_ ])(\w)/g, (_match, gap: string, letter: string) => (gap ? ' ' : '') + letter.toUpperCase())
