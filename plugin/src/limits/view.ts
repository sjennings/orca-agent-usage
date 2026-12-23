// The limits as the dashboard, the panel and the status bar show them.
import { burn, chartForecast, formatRate, localMidnight, nextLocalMidnight } from '../vendor/agent-usage/pace.js'
import {
  byDanger, clock, dryAt, dur, limitBlock, paceWords, short as shortWords, shortWhen, verdict, WEEKDAYS
} from '../vendor/agent-usage/limits.js'
import { MONTHS, weekSpan, weekView } from '../vendor/agent-usage/reduce.js'
import type { Chart, Level, Limits, Ruler, Tick, Verdict } from '../protocol'
import type { Preferences } from '../preferences'
import type { History, Past } from './history'
import { DAY_MS, HOUR_MS, type Limit, type Report } from './report'

/** A reading this old no longer says how fast the limit is being used. */
const OLD_MS = 6 * HOUR_MS
/** From here on a reading says how old it is. */
const AGED_MS = 15 * 60_000
const VERDICTS_MOST = 3

/** The rows `prepare` in reduce.js makes of the session files, as far as limits need them. */
export type UsageRow = { a: string; model: string; t: number | null; day: number; p: string; T: number; cost: number; est: number; pr?: number }

/** What upstream's `limitBlock` answers. */
type Block = any
type Seen = { limit: Limit; block: Block; past: Past | undefined; burst: { perHour: number; runsOutAt: number } | null; old: boolean }

export type LimitsInput = {
  report: Report | null
  error: string | null
  history: History
  rows: UsageRow[]
  preferences: Pick<Preferences, 'hidden' | 'schedule'>
  now: number
}

/** The agent, in the collector's words, whose sessions use a limit up. */
export function agentOf(limit: Limit): string | null {
  const known: Record<string, string> = {
    claude: 'claude', codex: 'codex', copilot: 'copilot', 'github-copilot': 'copilot', agy: 'agy', antigravity: 'agy', 'opencode-go': 'opencode'
  }
  return known[limit.provider] ?? null
}

/** The sessions that make up a limit's percentage, or null where that is not known. Only limits that cover everything
 * an agent runs, or one of its models, can be split. */
function rowsOf(limit: Limit, rows: UsageRow[]): UsageRow[] | null {
  const agent = agentOf(limit)
  if (!agent || limit.kind === 'short' || !['claude', 'codex', 'copilot'].includes(agent)) return null
  const own = rows.filter((row) => row.a === agent)
  const { model } = limit
  if (model) return own.filter((row) => row.model.toLowerCase().includes(model.toLowerCase()))
  return limit.main ? own : null
}

function look({ report, history, preferences, now }: LimitsInput) {
  const hidden = new Set(preferences.hidden)
  const shown = (report?.limits ?? []).filter((limit) => !hidden.has(limit.subscription))
  const seen: Seen[] = []
  const waiting: string[] = []
  const unopened: string[] = []
  for (const limit of shown) {
    if (limit.resets === null) { unopened.push(limit.label); continue }
    const block = limitBlock(limit.pct, limit.resets, limit.windowMs, now, preferences.schedule as never)
    if (!block) { waiting.push(limit.label); continue }
    const past = history.windows[limit.id]
    const old = now - limit.at > OLD_MS
    const burst = past && !old && limit.kind !== 'short' ? burn({ pct: limit.pct, resets: limit.resets, samples: past.samples }, limit.at, now) : null
    seen.push({ limit, block, past, burst, old })
  }
  return { shown, seen, waiting, unopened }
}

export function limitsView(input: LimitsInput, charts: boolean): Limits & { claims: string[] } {
  const { report, error, now, rows, preferences } = input
  const { shown, seen, waiting, unopened } = look(input)
  const ranked: Seen[] = byDanger(seen)
  const views = new Map<string, WeekView>()
  for (const item of seen) {
    if (item.limit.main || item.limit.model) {
      const view = usedBy(item, rows, now, preferences.schedule)
      if (view) views.set(item.limit.id, view)
    }
  }
  const main = ranked.filter(({ limit }) => limit.main)
  // The limits most in danger choose their projects' colors first.
  const claims = [...new Set(main.flatMap(({ limit }) => (views.get(limit.id)?.split ? views.get(limit.id)!.top : [])))]
  return {
    at: report?.at ?? null, error, waiting, unopened,
    allHidden: shown.length === 0 && (report?.limits.length ?? 0) > 0,
    rulers: seen.map((item) => ruler(item, views.get(item.limit.id), now)),
    verdicts: main.slice(0, VERDICTS_MOST).map((item) => verdictOf(item, now)),
    charts: charts ? main.flatMap((item) => {
      const view = views.get(item.limit.id)
      return view && item.limit.kind !== 'short' ? [chart(item, view, now)] : []
    }) : [],
    claims
  }
}

function verdictOf({ limit, block, burst, old }: Seen, now: number): Verdict {
  // Upstream says "week" or "month" itself, after the name.
  const { one, two } = verdict(limit.kind === 'short' ? limit.label : limit.name, block, burst, now)
  return { id: limit.id, level: block.level, old, one: one.replace(shortWords(block, now), short(block, now)), two }
}

function ruler({ limit, block, burst, old }: Seen, view: WeekView | undefined, now: number): Ruler {
  const pace = block.pace
  const dry = pace?.runsOutAt ? dryAt(pace.runsOutAt) : null
  const age = now - limit.at
  return {
    id: limit.id, subscription: limit.subscription, provider: limit.provider, label: limit.label, kind: limit.kind, main: limit.main,
    pct: limit.pct, even: block.even, level: block.level,
    projected: pace?.state === 'out' ? 100 : Math.min(100, pace?.projected ?? limit.pct),
    pace: pace?.state === 'out' ? 'dry' : paceWords(block),
    words: short(block, now),
    dry: dry ? when(dry, now) : null,
    resets: when(block.resets, now),
    age: age > AGED_MS ? `read ${dur(age)} ago` : null,
    old,
    surge: burst ? `${formatRate(burst.perHour)}%/h` : null,
    segments: view?.split ? segments(view, limit.pct) : null,
    ticks: ticks(limit, block, now)
  }
}

/** The projects' points, scaled to the reading on the ruler, with everything unnamed last. */
function segments(view: WeekView, pct: number): Ruler['segments'] {
  const named = view.pts.filter(([project]) => view.top.includes(project))
  const sum = view.pts.reduce((all, [, points]) => all + points, 0) + view.ptsRest
  if (!(sum > 0)) return null
  const scaled = named.map(([project, points]) => ({ project: project as string | null, points: points * pct / sum }))
  const rest = pct - scaled.reduce((all, { points }) => all + points, 0)
  return rest > 0.05 ? [...scaled, { project: null, points: rest }] : scaled
}

const date = (ms: number) => `${new Date(ms).getDate()} ${MONTHS[new Date(ms).getMonth()]}`

/** Where the days, or the hours, of a window begin on its ruler. A long window's ruler runs at the even pace. */
function ticks(limit: Limit, block: Block, now: number): Tick[] {
  if (block.time) return days(block.start, block.resets, limit.kind === 'month', now, (ms) => block.time.even(ms))
  const x = (ms: number) => (ms - block.start) / (block.resets - block.start) * 100
  const step = Math.max(1, Math.ceil((block.resets - block.start) / HOUR_MS / 8)) * HOUR_MS
  const all: Tick[] = []
  for (let at = Math.ceil(block.start / HOUR_MS) * HOUR_MS; at < block.resets; at += step) {
    all.push({ x: x(at), end: x(Math.min(at + step, block.resets)), label: clock(at), ...(now >= at && now < at + step ? { now: true } : {}) })
  }
  return all
}

function days(start: number, end: number, month: boolean, now: number, x: (ms: number) => number): Tick[] {
  const today = localMidnight(now)
  const all: Tick[] = []
  for (let day = localMidnight(start); day < end; day = nextLocalMidnight(day)) {
    const noon = day + DAY_MS / 2
    const monday = new Date(noon).getDay() === 1
    all.push({
      x: x(Math.max(day, start)),
      end: month && monday ? 100 : x(Math.min(nextLocalMidnight(day), end)),
      label: month ? (monday ? date(noon) : '') : WEEKDAYS[new Date(noon).getDay()].slice(0, 3),
      ...(day === today ? { now: true } : {})
    })
  }
  return all
}

/** What upstream's `weekView` answers for a window that is open. */
type WeekView = {
  split: boolean
  none?: boolean
  start: number; end: number; now: number
  top: string[]; times: number[]; tops: number[][]
  even: [number, number][]; projection: [number, number][] | null
  pts: [string, number][]; ptsRest: number
  /** Every reading of this window, the last one included. */
  readings: [number, number][]
  cost: number; tok: number; pr?: number
  earlier: { resets: number; peak: number; ended?: number }[]
}

function usedBy({ limit, block, past }: Seen, rows: UsageRow[], now: number, schedule: Preferences['schedule']): WeekView | null {
  if (limit.kind === 'short') return null
  const own = rowsOf(limit, rows)
  // reduce.js draws a month for "copilot" and a week for every other agent.
  const month = limit.kind === 'month'
  const as = month ? 'copilot' : 'claude'
  const window = { pct: limit.pct, resets: limit.resets, start: limit.start, samples: past?.samples, trail: past?.trail, restarts: past?.restarts }
  const reading = { at: limit.at, source: 'model-runway', ...(month ? { month: window, months: past?.earlier } : { week: window, weeks: past?.earlier }) }
  const view = weekView({ rows: (own ?? []).map((row) => ({ ...row, a: as })), [as]: reading }, now, as) as unknown as WeekView
  if (view.none) return null
  if (schedule || limit.windowMs !== view.end - view.start) {
    Object.assign(view, chartForecast(block.time, block.pct, now, view.start, block.pace))
  }
  if (own) return { ...view, split: true }
  // No session says how such a limit was used between two readings: a straight line claims the least.
  const points: [number, number][] = [[view.start, 0], ...view.readings]
  if (points[points.length - 1][0] < view.now) points.push([view.now, limit.pct])
  return { ...view, split: false, top: [], times: points.map(([at]) => at), tops: [points.map(([, pct]) => pct)] }
}

function chart({ limit, block, burst }: Seen, view: WeekView, now: number): Chart {
  const month = limit.kind === 'month'
  const dry = block.pace?.runsOutAt ? dryAt(block.pace.runsOutAt) : null
  const x = (ms: number) => (ms - view.start) / (view.end - view.start) * 100
  const used = view.tops[view.tops.length - 1]
  const first = view.split ? undefined : view.readings[0]?.[0]
  return {
    id: limit.id, label: limit.label, provider: limit.provider, level: block.level, month,
    start: view.start, end: view.end, now: view.now, pct: limit.pct,
    times: view.times, tops: view.tops, projects: view.top, split: view.split,
    even: view.even, projection: view.projection,
    surge: burst ? [[view.now, used[used.length - 1]], [burst.runsOutAt, 100]] : null,
    dryAt: dry, dryFor: dry ? dur(view.end - dry) : null,
    days: days(view.start, view.end, month, now, x),
    since: first !== undefined && first - view.start > DAY_MS / 2 ? `readings since ${dayAndTime(first)}` : null,
    perPoint: view.split && !month && limit.pct >= 5 && view.cost > 0 ? cents(view.cost / limit.pct) : null,
    burning: null,
    earlier: view.earlier.map(({ resets, peak, ended }) => ({
      span: month ? monthOf(resets) : weekSpan(resets, ended), peak: Math.round(peak),
      words: peak >= 100 ? 'ran dry' : `${Math.round(peak)}%`,
      level: peak >= 100 ? 'out' : peak >= 85 ? 'tight' : 'ok' as Level, cut: Boolean(ended)
    }))
  }
}

/** "Fri 11:30" within the week, and "15 Jan 11:30" beyond it, where a weekday would name the wrong day. */
const when = (ms: number, now: number) => (ms - now < 6.5 * DAY_MS ? shortWhen(ms, now) : dayAndTime(ms))

/** Upstream's few words for a limit, with the same care for days beyond the week. */
function short(block: Block, now: number): string {
  const dry = block.pace?.runsOutAt ? dryAt(block.pace.runsOutAt) : null
  if (block.pace?.state === 'out') return `dry until ${when(block.resets, now)}`
  return dry && dry - now >= 6.5 * DAY_MS ? `dry ~${date(dry)}` : shortWords(block, now)
}

const dayAndTime = (ms: number) => `${date(ms)} ${clock(ms)}`
const cents = (dollars: number) => (dollars >= 10 ? `$${Math.round(dollars)}` : `$${dollars.toFixed(2)}`)
/** The month a window mostly lay in. */
const monthOf = (resets: number) => { const middle = new Date(resets - 15 * DAY_MS); return `${MONTHS[middle.getMonth()]} ${middle.getFullYear()}` }

/** Percent of a limit an hour, for what one project used in the last hour, by what the window so far cost. */
export function perHour(limit: Limit, rows: UsageRow[], recent: { cost60: number; tok60: number }): string {
  const own = rowsOf(limit, rows)
  if (!own || limit.start === null || !(limit.pct > 0) || limit.kind !== 'week') return ''
  let cost = 0
  let tokens = 0
  for (const row of own) if (row.t !== null && row.t + HOUR_MS > limit.start) { cost += row.cost; tokens += row.T }
  const rate = cost > 0 && recent.cost60 > 0 ? recent.cost60 * limit.pct / cost : tokens > 0 ? recent.tok60 * limit.pct / tokens : 0
  return !(rate > 0) ? '' : rate < 0.05 ? '<0.1%/h' : `${rate < 10 ? rate.toFixed(1) : Math.round(rate)}%/h`
}

export type Glance = { text: string; tooltip: string; tone: 'neutral' | 'warning' | 'danger' }

/** The status bar: the limit that needs a look first. */
export function glance(input: LimitsInput): Glance {
  const { seen, waiting } = look(input)
  if (!seen.length) {
    const why = input.error ?? (waiting.length ? 'Awaiting a reading' : input.report ? 'No limits to show' : 'Reading limits')
    return { text: 'Usage', tooltip: clip(`Agent Usage: ${why}`, 256), tone: 'neutral' }
  }
  // An empty limit needs no watching until it resets; the next to run dry does.
  const ranked: Seen[] = byDanger(seen)
  const first = ranked.find(({ block }) => block.level !== 'out') ?? ranked[0]
  const dry = ranked.filter(({ block }) => block.level === 'out').length
  const say = ({ limit, block, old }: Seen) => `${limit.label} ${Math.round(limit.pct)}%, ${old ? 'an old reading' : short(block, input.now)}`
  return {
    text: clip(`${first.limit.label} ${Math.round(first.limit.pct)}%${first.block.level === 'ok' || first.old ? '' : `, ${short(first.block, input.now)}`}${dry && first.block.level !== 'out' ? `, ${dry} dry` : ''}`, 64),
    tooltip: clip([...(input.error ? [`Last reading failed: ${input.error}`] : []), ...ranked.map(say)].join('\n'), 256),
    tone: ranked.some(({ block, old }) => !old && (block.level === 'out' || block.level === 'over')) ? 'danger'
      : ranked.some(({ block, old }) => !old && block.level === 'tight') ? 'warning' : 'neutral'
  }
}

const clip = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)
