import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Doc } from '../src/collect'

/** A Tuesday noon, local time, so days and weeks fall the same everywhere. */
export const NOW = new Date(2026, 11, 22, 12).getTime()
export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const iso = (ms: number) => new Date(ms).toISOString()

/** What `model-runway --json --full` answers, one provider of each kind seen. */
export const REPORT = {
  generatedAt: iso(NOW), schemaVersion: 5,
  providers: [
    { provider: 'claude', label: 'Claude', plan: 'max', state: { status: 'fresh', refreshedAt: iso(NOW - 60_000) }, windows: [
      { id: 'seven_day', label: 'week', kind: 'weekly', percentUsed: 35, percentRemaining: 65, resetsAt: iso(NOW + 4 * DAY), windowSeconds: 604800 },
      { id: 'five_hour', label: 'session', kind: 'session', percentUsed: 60, percentRemaining: 40, resetsAt: iso(NOW + 4 * HOUR), windowSeconds: 18000 },
      { id: 'model:fable', label: 'Fable week', kind: 'model', percentUsed: 17, percentRemaining: 83, resetsAt: iso(NOW + 4 * DAY), windowSeconds: 604800 }] },
    { provider: 'codex', label: 'Codex', state: { status: 'stale', refreshedAt: iso(NOW - 8 * HOUR) }, windows: [
      { id: 'weekly', label: 'week', kind: 'weekly', percentRemaining: 5, resetsAt: iso(NOW + 5 * DAY), windowSeconds: 604800 }] },
    { provider: 'agy', label: 'Antigravity', state: { status: 'fresh' }, windows: [
      { id: 'gemini_5h', label: 'Gemini 5-hour', kind: 'session', percentUsed: 0, resetsAt: iso(NOW + 5 * HOUR), windowSeconds: 18000 },
      { id: 'gemini_weekly', label: 'Gemini weekly', kind: 'weekly', percentUsed: 1, resetsAt: iso(NOW + 5 * DAY), windowSeconds: 604800 },
      { id: 'claude_gpt_weekly', label: 'Claude/GPT weekly', kind: 'weekly', percentUsed: 0, percentRemaining: 100, windowSeconds: 604800 }] },
    { provider: 'zai', label: 'Z.AI', state: { status: 'fresh' }, windows: [
      { id: 'mcp_month', label: 'MCP month', kind: 'monthly', percentUsed: 1, resetsAt: '2027-03-31T12:00:00.000Z' }] },
    { provider: 'kimi', label: 'Kimi', state: { status: 'fresh' }, windows: [
      { id: 'month_total', label: 'month', kind: 'monthly', percentUsed: 90.16, startsAt: iso(NOW - 26 * DAY), resetsAt: iso(NOW + 4 * DAY) },
      { id: 'month_code', label: 'code month', kind: 'monthly', percentUsed: 52.94, shareOf: 'month_total', resetsAt: iso(NOW + 4 * DAY) }] },
    { provider: 'minimax', label: 'MiniMax', state: { status: 'fresh' }, windows: [
      { id: 'model:general:window:4h', label: 'general 4h', kind: 'model', percentUsed: 0, resetsAt: iso(NOW + HOUR), windowSeconds: 14400 },
      { id: 'model:general:7d', label: 'general 7d', kind: 'model', percentUsed: 21, resetsAt: iso(NOW + 5 * DAY), windowSeconds: 604800 }] },
    { provider: 'deepseek', label: 'DeepSeek', state: { status: 'fresh' }, windows: [], credits: { remaining: 27.22, unit: 'usd' } },
    { provider: 'grok', label: 'Grok', state: { status: 'error', message: 'Sign in again' }, windows: [] }
  ]
}

const pad = (value: number) => String(value).padStart(2, '0')
const day = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

type Use = { agent?: string; project?: string; model?: string; ago?: number; tokens?: number; cost?: number }
export const row = ({ agent = 'claude', project = '/srv/work/app', model = 'claude-opus-5-6', ago = HOUR, tokens = 1000, cost = 1 }: Use) => ({
  d: day(NOW - ago), h: new Date(NOW - ago).getHours(), agent, where: 'host', box: null, project, model, sub: false,
  n: 1, in: tokens, out: 0, cw: 0, cr: 0, cost
})

export const doc = (rows: Use[], more: Record<string, unknown> = {}): Doc => ({
  v: 3, at: NOW, tz: 'UTC', took: { docker: 'absent' }, limits: {}, sessions: [], older: null, top: [], recent: [], other: {}, ...more, rows: rows.map(row)
})

export const folder = () => mkdtemp(join(tmpdir(), 'agent-usage-'))
export async function put(file: string, text: string, mode?: number): Promise<string> {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text)
  if (mode) await chmod(file, mode)
  return file
}
