// The collectors' documents as what the lower half of the dashboard shows.
import * as alias from './vendor/agent-usage/alias.js'
import { clock, WEEKDAYS } from './vendor/agent-usage/limits.js'
import { AGENT_IDS, agentOf } from './vendor/agent-usage/usage-agents.js'
import {
  burning, EVAL_BOX, MONTHS, prepare, RANGES, rangeView, SCRATCH_KEY, shiftDay, tokens, yearView
} from './vendor/agent-usage/reduce.js'
import { fnv } from './vendor/agent-usage/remote-run.js'
import type { Doc } from './collect'
import type { UsageRow } from './limits/view'
import type { Preferences } from './preferences'
import type { Burning, Figures, RangeId, Row, Usage } from './protocol'

const DAY_MS = 86_400_000
const QUIET_MS = 15 * 60_000
const BURNING_ROWS = 3
/** Models under this share of the range are summed in one line. */
const SMALL = 0.01

export type Machine = { name: string; state: 'read' | 'reading' | 'failed'; problem?: string }
type Project = { key: string; name: string; dim: string; path: string | null; machine: string | null; far?: boolean }
type Recent = { p: string; agent: string; tok60: number; cost60: number; last: number }
type RawFigures = { T: number; tok: number[]; cost: number; est: number }

/** What `prepare` in reduce.js answers, as far as it is read here. */
export type Data = {
  rows: (UsageRow & { from: string; m: string | null; n: number })[]
  projects: Record<string, Project>
  recent: Recent[]
  models: { agent: string; model: string; auto: boolean; T: number }[]
  docker: Record<string, string>
  firstRecord: number | null
  [part: string]: unknown
}

export function reduce(docs: { machine: string | null; doc: Doc }[], now: number, preferences: Pick<Preferences, 'modelRules' | 'modelPrices'>): Data {
  // The collector's own limits are dropped: model-runway's are the only ones shown.
  const bare = docs.map(({ machine, doc }) => ({ machine, doc: { ...doc, limits: {} } }))
  const data = prepare(bare as never, now, preferences.modelRules, preferences.modelPrices) as unknown as Data
  // A history may hold agents this collector does not read. reduce.js would count them as Claude's.
  for (const row of data.rows) if (row.a !== 'other' && !AGENT_IDS.includes(row.a)) row.a = 'other'
  return data
}

/** A project's name in the views: its key holds its folder, which the views do not need. */
export const projectId = (key: string) => fnv(key)

export type UsageInput = {
  data: Data
  at: number
  now: number
  range: RangeId
  /** A project's id, or null. */
  filter: string | null
  /** The projects the limits gave a color, by key. */
  claims: string[]
  machines: Machine[]
  hideNames: boolean
  /** Folders of the person's local workspaces, for the projects that can be opened. */
  folders: Set<string>
}

export function usageView({ data, at, now, range: id, filter: wanted, claims, machines, hideNames, folders }: UsageInput): Usage {
  const keys = new Map(Object.keys(data.projects).map((key) => [projectId(key), key]))
  const filter = wanted === null ? null : keys.get(wanted) ?? null
  const range = RANGES.find((one) => one.id === id)!
  const view = rangeView(data as never, id, filter as never, now, claims)
  const label = labels(data.projects, machines, hideNames)
  const figures = ({ T, tok, cost, est }: RawFigures): Figures => ({
    tokens: tokens(T), cost: money(cost, est), parts: [0, 1, 2, 3].map((i) => tokens(tok[i])) as Figures['parts']
  })
  const count = view.bars.length
  const scale = niceStep(view.most || 1)
  return {
    at, range: id, filter: filter === null ? null : wanted, title: range.title, empty: view.empty ? range.empty : null,
    figures: figures({ T: view.T, tok: view.tokens, cost: view.cost, est: view.est }),
    change: view.prev && range.before ? changeWords(view.prev.change, range.before) : null,
    colors: view.segKeys.map(projectId),
    names: Object.fromEntries(Object.values(data.projects).map((project) => [projectId(project.key), {
      name: label.project(project.key), mark: label.mark(project),
      open: project.machine === null && project.path !== null && folders.has(project.path)
    }])),
    bars: view.bars.map((bar, i) => ({
      title: barTitle(view.unit, bar.at), tick: barTick(view.unit, id, bar.at, i, count),
      parts: bar.segs.map((v: number) => v / (view.most || 1)), figures: figures({ ...bar, T: bar.v })
    })),
    scale: [1, 2, 3].map((n) => ({ at: n * scale / (view.most || 1), label: tokens(n * scale) })).filter((line) => line.at <= 0.96),
    before: view.older ? olderWords(view.older) : null,
    projects: view.projects.map((project) => ({
      key: projectId(project.key), tokens: tokens(project.T), cost: money(project.cost, project.est), share: share(project.share),
      line: lineOf((view.sparks as Record<string, number[]>)[project.key]), figures: figures(project)
    })),
    sessionsTitle: id === 'all' ? 'Biggest sessions, last 31 days' : 'Biggest sessions',
    sessions: view.biggest.map((session: { p: string; title: string | null; from: string; last: number; tok: number; cost: number | null; est: number; sub: number }) => ({
      title: titleOf(session, hideNames), project: projectId(session.p),
      detail: [label.project(session.p), dayWord(session.last, now), session.sub > 0.5 ? 'mostly subagents' : ''].filter(Boolean).join(', '),
      tokens: tokens(session.tok), cost: money(session.cost ?? 0, session.est)
    })),
    models: modelGroups(view),
    machines: machineRows(view.machines, label),
    quietMachines: machines
      .filter(({ name, state }) => state !== 'read' || !view.machines.some(({ m }) => m === name))
      .map(({ name, state }) => ({ name: label.machine(name), state: state === 'reading' ? 'reading…' : state === 'failed' ? 'unreachable' : 'idle' })),
    warnings: Object.entries(data.docker).filter(([, state]) => state !== 'ok' && state !== 'absent').map(([machine, state]) =>
      `${label.machine(machine)}: ${state === 'timeout' ? 'Docker did not answer' : `Docker failed: ${state}`}`),
    subagents: view.sub === null ? null : share(view.sub),
    year: year(data, now)
  }
}

/** Every name a view shows, made up when names are hidden. */
function labels(projects: Record<string, Project>, machines: Machine[], hidden: boolean) {
  const machine = (name: string | null) => (!name ? 'This computer' : hidden ? alias.machine(name) : name)
  return {
    machine,
    box: (name: string) => (hidden ? alias.project(name) : name),
    project: (key: string) => {
      const name = projects[key]?.name ?? 'Unknown project'
      return hidden && key !== SCRATCH_KEY ? alias.project(name) : name
    },
    /** What tells two projects of one name apart. Made-up names need none, and it would give the real ones away. */
    mark: ({ dim, far, machine: on }: Project) => (hidden ? '' : [dim, far && machines.length ? machine(on) : ''].filter(Boolean).join(', '))
  }
}

export function burningNow(data: Data, agent: string, rate: (recent: Recent) => string, working: Map<string, string[]>, now: number): Burning {
  const { rows, more, moreTok } = (burning(data.recent as never, BURNING_ROWS, [agent]) as unknown as Record<string, { rows: Recent[]; more: number; moreTok: number }>)[agent]
  return {
    rows: rows.map((recent) => {
      const at = working.get(data.projects[recent.p]?.path ?? '') ?? []
      return {
        project: projectId(recent.p), tokens: tokens(recent.tok60), perHour: rate(recent), quiet: now - recent.last > QUIET_MS,
        working: at.length, ...(at.length ? { terminal: at[0] } : {})
      }
    }),
    more: more ? `${more} more, ${tokens(moreTok)} tokens` : null
  }
}

type View = ReturnType<typeof rangeView>
type ModelView = { id: string; name: string; T: number; cost: number; est: number; priced: boolean; share: number; from: string; pr?: number }

function modelGroups(view: View): Usage['models'] {
  const groups = Object.entries(view.byAgent as unknown as Record<string, { T: number; cost: number; est: number; pr?: number; models: ModelView[] }>)
    .map(([agent, group]) => ({ agent, name: agentOf(agent)?.long ?? agent, ...group }))
  if (view.other.length) groups.push({ agent: 'other', name: 'Other models', ...view.ogroup, models: view.other as unknown as ModelView[] })
  const top = Math.max(...groups.map(({ models }) => models[0]?.share ?? 0)) || 1
  return groups.map(({ agent, name, T, cost, est, pr, models }) => {
    const small = models.slice(1).filter((model) => model.share < SMALL)
    const folded = small.length > 1 ? new Set(small) : new Set()
    return {
      agent, name, tokens: tokens(T), cost: agent === 'copilot' ? (pr ? `${Math.round(pr)} requests` : '') : money(cost, est),
      rows: models.filter((model) => !folded.has(model)).map((model): Row => ({
        name: model.name, tokens: tokens(model.T), cost: money(model.cost, model.est), share: share(model.share), bar: model.share / top,
        ...(agent === 'other'
          ? { note: `${origin(model.from)}${model.priced ? '' : ', no price'}`, ...(model.priced || !agentOf(model.from)?.otherRules ? {} : { model: model.id }) }
          : model.priced || agent === 'copilot' || agent === 'agy' ? {} : { note: 'no price' })
      })),
      more: folded.size ? `${folded.size} more, ${share(small.reduce((all, model) => all + model.share, 0))}` : null
    }
  })
}

const NAMES: Record<string, string> = { pi: 'Pi', polytoken: 'Polytoken' }
const origin = (agent: string) => agentOf(agent)?.long ?? NAMES[agent] ?? agent

function machineRows(rows: View['machines'], label: ReturnType<typeof labels>): Usage['machines'] {
  const top = Math.max(1, ...rows.map(({ T }) => T))
  const machines: Usage['machines'] = []
  for (const row of rows) {
    const drawn = { tokens: tokens(row.T), cost: money(row.cost, row.est), share: share(row.share), bar: row.T / top }
    if (row.box === null) machines.push({ ...drawn, id: row.m ? fnv(row.m) : 'here', name: label.machine(row.m), boxes: [] })
    else {
      const evals = row.box === EVAL_BOX
      machines[machines.length - 1]?.boxes.push({ ...drawn, name: evals ? 'Plugin evals' : label.box(row.box), ...(evals ? {} : { note: 'container' }) })
    }
  }
  return machines
}

function titleOf({ title, from }: { title: string | null; from: string }, hidden: boolean): string {
  if (title) return hidden ? alias.title(title) : title
  return from === 'codex' ? 'Codex session' : from === 'agy' ? 'Antigravity session' : 'Untitled session'
}

function year(data: Data, now: number): Usage['year'] {
  const view = yearView(data as never, now)
  const words: Record<number, string> = {}
  view.steps.forEach((step: number, i: number) => {
    if (step < 0) return
    const day = shiftDay(view.first, i)
    const [T, cost, messages] = (view.vals as Record<number, number[]>)[i] ?? []
    const name = `${WEEKDAYS[new Date(day).getDay()].slice(0, 3)} ${date(day)}`
    words[i] = T === undefined ? `${name}: no record` : messages ? `${name}: ${messages.toLocaleString('en-US')} messages`
      : `${name}: ${tokens(T)} tokens${cost > 0 ? `, ${money(cost, 0)}` : ''}`
  })
  const { busiest, active, days, streak } = view.records as { busiest: { day: number; T: number } | null; active: number; days: number; streak: number }
  return {
    steps: view.steps, words, months: view.months as [number, string][], split: view.split, caption: view.caption,
    records: [
      ['Busiest day', busiest ? `${date(busiest.day)}, ${tokens(busiest.T)}` : '—'],
      ['Active days', days ? `${active} of ${days}` : '—'],
      ['Longest streak', `${streak} ${streak === 1 ? 'day' : 'days'}`]
    ]
  }
}

const date = (ms: number) => `${new Date(ms).getDate()} ${MONTHS[new Date(ms).getMonth()]}`

/** An estimate, in part or in whole, is marked. Nothing is said about no cost at all. */
export function money(dollars: number, estimated: number): string {
  if (!(dollars > 0)) return ''
  const amount = dollars < 0.01 ? '<$0.01' : dollars < 100 ? `$${dollars.toFixed(2)}` : `$${Math.round(dollars).toLocaleString('en-US')}`
  return estimated > dollars * 0.005 ? `≈ ${amount}` : amount
}

export const share = (part: number | null) =>
  part === null || !(part > 0) ? '' : part < 0.01 ? '<1%' : `${Math.round(part * 100)}%`

function changeWords(change: number, before: string): string {
  const n = Math.round(Math.abs(change) * 100)
  return n === 0 ? `flat against ${before}` : `${change > 0 ? 'up' : 'down'} ${n}% on ${before}`
}

function barTitle(unit: string, at: number): string {
  if (unit === 'hour') return `${WEEKDAYS[new Date(at).getDay()].slice(0, 3)} ${clock(at)}`
  return unit === 'week' ? `Week of ${date(at)}` : `${WEEKDAYS[new Date(at).getDay()]} ${date(at)}`
}

function barTick(unit: string, range: RangeId, at: number, i: number, count: number): string {
  if (i === count - 1) return unit === 'hour' ? 'now' : unit === 'week' ? 'this week' : 'today'
  if (unit === 'hour') return new Date(at).getHours() % 6 === 0 ? clock(at) : ''
  if (range === 'week') return WEEKDAYS[new Date(at).getDay()].slice(0, 3)
  return (count - 1 - i) % 7 === 0 && (unit !== 'week' || count - 1 - i >= 10) ? date(at) : ''
}

/** A round amount that fits at least twice under `most`. */
function niceStep(most: number): number {
  const size = 10 ** Math.floor(Math.log10(most / 2))
  const n = most / 2 / size
  return (n >= 5 ? 5 : n >= 2 ? 2 : 1) * size
}

function lineOf(values: number[] | undefined): number[] | null {
  if (!values || values.length < 2) return null
  const most = Math.max(...values)
  return most > 0 ? values.map((v) => Math.round(v / most * 100) / 100) : null
}

function dayWord(ms: number, now: number): string {
  const day = shiftDay(ms, 0)
  if (day === shiftDay(now, 0)) return 'today'
  if (day === shiftDay(now, -1)) return 'yesterday'
  return now - ms < 6 * DAY_MS ? WEEKDAYS[new Date(ms).getDay()].slice(0, 3) : date(ms)
}

function olderWords({ msgs, sessions, since, before }: { msgs: number; sessions: number; since: number | null; before: number | null }): string {
  const n = (value: number) => value.toLocaleString('en-US')
  return `Before ${before ? date(before) : 'the first transcript'}: ${n(msgs)} messages, ${n(sessions)} sessions${since ? ` since ${date(since)}` : ''}`
}
