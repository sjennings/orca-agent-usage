// What the worker and its views say to each other. Every answer is plain JSON.
import type { Kind } from './limits/report'
import type { Preferences } from './preferences'

export type Level = 'ok' | 'tight' | 'over' | 'out'
export type RangeId = 'day' | 'week' | 'month' | 'all'

export type Tick = { x: number; label: string; end: number; now?: boolean }
/** One limit, ready to draw. */
export type Ruler = {
  id: string
  subscription: string
  provider: string
  label: string
  kind: Kind
  main: boolean
  pct: number
  /** Where an even pace would be now, in percent. */
  even: number
  /** Where this pace ends at the reset, in percent, at most 100 once it runs dry. */
  projected: number
  level: Level
  /** "17 points over pace". */
  pace: string
  /** "dry Fri ~11:30", "heading for 86%". */
  words: string
  /** "Fri 11:30", when this pace runs dry before the reset. */
  dry: string | null
  resets: string
  /** How old the reading is, once that matters. */
  age: string | null
  old: boolean
  surge: string | null
  /** The part of the percentage each project used, where sessions show it. Null: every other project. */
  segments: { project: string | null; points: number }[] | null
  ticks: Tick[]
}

export type Verdict = { id: string; level: Level; old: boolean; one: string; two: string }

export type Chart = {
  id: string
  label: string
  provider: string
  level: Level
  month: boolean
  start: number
  end: number
  now: number
  pct: number
  /** The top edge of each project's band at each of `times`; the last band is every other project. */
  times: number[]
  tops: number[][]
  projects: string[]
  split: boolean
  even: [number, number][]
  projection: [number, number][] | null
  surge: [number, number][] | null
  dryAt: number | null
  dryFor: string | null
  days: Tick[]
  /** When the first reading was, where the line before it is only drawn straight. */
  since: string | null
  /** What one percent costs at API prices. */
  perPoint: string | null
  /** Null where no agent's sessions belong to this limit. */
  burning: Burning | null
  earlier: { span: string; peak: number; words: string; level: Level; cut: boolean }[]
}
export type Burning = {
  rows: { project: string; tokens: string; perHour: string; quiet: boolean; working: number; terminal?: string }[]
  more: string | null
}

export type Limits = {
  /** When model-runway last answered. */
  at: number | null
  error: string | null
  rulers: Ruler[]
  verdicts: Verdict[]
  charts: Chart[]
  /** Limits whose window ended after the last reading. */
  waiting: string[]
  /** Limits whose window opens with the first use. */
  unopened: string[]
  allHidden: boolean
}

export type Figures = { tokens: string; cost: string; parts: [input: string, output: string, cacheWrite: string, cacheRead: string] }
export type Row = { name: string; tokens: string; cost: string; share: string; bar: number; note?: string; model?: string }
export type Usage = {
  at: number
  range: RangeId
  filter: string | null
  title: string
  empty: string | null
  figures: Figures
  change: string | null
  /** The projects with a color, in the order of the colors. */
  colors: string[]
  names: Record<string, { name: string; mark: string; open: boolean }>
  bars: { title: string; tick: string; parts: number[]; figures: Figures }[]
  scale: { at: number; label: string }[]
  before: string | null
  projects: (Omit<Row, 'name' | 'bar'> & { key: string; line: number[] | null; figures: Figures })[]
  sessions: { title: string; project: string; detail: string; tokens: string; cost: string }[]
  sessionsTitle: string
  models: { agent: string; name: string; tokens: string; cost: string; rows: Row[]; more: string | null }[]
  machines: (Row & { id: string; boxes: Row[] })[]
  quietMachines: { name: string; state: string }[]
  warnings: string[]
  subagents: string | null
  year: {
    steps: number[]
    words: Record<number, string>
    months: [number, string][]
    split: number | null
    caption: string
    records: [string, string][]
  }
}

export type Dashboard = {
  now: number
  /** What is being read right now. */
  busy: { limits: boolean; usage: boolean; machines: number }
  working: number
  simple: boolean
  hideNames: boolean
  limits: Limits
  usage: Usage | null
  usageError: string | null
}

export type SettingsView = {
  preferences: Preferences
  subscriptions: { id: string; name: string; detail: string }[]
  silent: { name: string; reason: string }[]
  agents: { id: string; name: string; files: string }[]
  models: { agent: string; model: string; auto: boolean }[]
  machines: { name: string; state: string }[]
  problem: string | null
}

declare module 'orca' {
  interface PluginRequests {
    /** `view` is false for the narrow panel, which draws no charts. */
    'dashboard.read': { input: { range: RangeId; filter: string | null; charts: boolean }; output: Dashboard }
    'dashboard.refresh': { input: Record<string, never>; output: null }
    'dashboard.open': { input: Record<string, never>; output: null }
    'settings.read': { input: Record<string, never>; output: SettingsView }
    'settings.change': { input: { change: Partial<Preferences> }; output: SettingsView }
    'project.open': { input: { project: string }; output: null }
    'agent.show': { input: { terminal: string }; output: null }
  }
  interface PluginPanelEvents {
    /** Something a view shows has changed. */
    changed: Record<string, never>
  }
}
