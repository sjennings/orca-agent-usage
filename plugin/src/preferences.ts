import { validWeek } from './vendor/agent-usage/forecast-schedule.js'
import { cleanPrices, cleanRules } from './vendor/agent-usage/model-rules.js'
import { AGENT_IDS } from './vendor/agent-usage/usage-agents.js'

export type Price = { in: number; out: number; cached?: number }
/** Seven days from Monday, each a list of active periods in minutes since midnight. */
export type Week = [start: number, end: number][][]

export type Preferences = {
  /** Limits and forecasts only: no session file is read. */
  simple: boolean
  hideNames: boolean
  /** Subscriptions left out of the limits. */
  hidden: string[]
  /** Agents whose session files are not read. */
  agentsOff: string[]
  devcontainers: boolean
  modelRules: Record<string, 'other' | 'agent'>
  modelPrices: Record<string, Price>
  /** Null is 08:00 to midnight every day. */
  schedule: Week | null
  /** SSH hosts whose session files are read too. */
  machines: string[]
  /** The path of model-runway, or '' to look for it. */
  command: string
}

export const PREFERENCES_KEY = 'preferences'

const strings = (value: unknown, valid: (text: string) => boolean): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(valid))] : []

/** A name or alias ssh takes as a host, and never as an option. */
export const isHost = (text: string) => /^[A-Za-z0-9_][A-Za-z0-9._@:-]{0,252}$/.test(text)

/** Whatever was saved or sent, as preferences: what does not belong is left out. */
export function cleanPreferences(value: unknown): Preferences {
  const saved = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return {
    simple: saved.simple === true,
    hideNames: saved.hideNames === true,
    hidden: strings(saved.hidden, Boolean).slice(0, 200),
    agentsOff: strings(saved.agentsOff, (id) => AGENT_IDS.includes(id)),
    devcontainers: saved.devcontainers !== false,
    modelRules: cleanRules(saved.modelRules) as Preferences['modelRules'],
    modelPrices: cleanPrices(saved.modelPrices) as Preferences['modelPrices'],
    schedule: validWeek(saved.schedule) ? (saved.schedule as Week) : null,
    machines: strings(saved.machines, isHost).slice(0, 20),
    command: typeof saved.command === 'string' ? saved.command.trim().slice(0, 1024) : ''
  }
}
