// Runs upstream's collector here and on the person's other machines. It reads the agents' session
// files and prints one JSON document of token counts; no session text leaves the machine it is on,
// except the titles of the biggest sessions.
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Preferences } from './preferences'
import { complaint, run, runNode, type RunResult } from './run'
import { prepareRemote, runRemote } from './vendor/agent-usage/remote-run.js'

const COLLECTOR = fileURLToPath(new URL('./vendor/agent-usage/collect.mjs', import.meta.url))
const TIMEOUT_MS = 120_000

/** The collector's answer. reduce.js reads it and checks each part. */
export type Doc = { rows: Record<string, unknown>[]; limits?: unknown; [part: string]: unknown }
type Scan = Pick<Preferences, 'agentsOff' | 'devcontainers'>

/** Limits come from model-runway, so the collector is told to read none and to contact no provider. */
export function flags({ agentsOff, devcontainers }: Scan): string[] {
  return ['--no-quotas', ...(devcontainers ? [] : ['--no-devcontainers']), ...agentsOff.map((id) => `--no-${id}`)]
}

export async function collectHere(state: string, scan: Scan, signal?: AbortSignal): Promise<Doc> {
  await adoptHistory(state)
  return documentOf(await runNode([COLLECTOR, '--state', state, ...flags(scan)], { timeout: TIMEOUT_MS, signal }))
}

/** `host` is one `isHost` accepts. The collector is copied there once, into ~/.cache/herdr-agent-usage. */
export async function collectThere(host: string, scan: Scan, signal?: AbortSignal): Promise<Doc> {
  const collector = prepareRemote(await readFile(COLLECTOR, 'utf8'))
  const exec = (program: string, args: string[], { timeout = TIMEOUT_MS } = {}): Promise<RunResult> =>
    run('ssh', [...SSH, '--', host, [program, ...args].map(quoted).join(' ')], { timeout, signal })
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  // The clock covers the copy too, so a slow machine cannot hold up the others.
  return documentOf(await runRemote(exec, host, collector, flags(scan), { tz: tz as never, timeout: TIMEOUT_MS } as never))
}

// Never a prompt: nobody would see it.
const SSH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10']
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

function documentOf(result: RunResult): Doc {
  if (result.code !== 0) throw new Error(complaint(result, 'The collector'))
  const doc = JSON.parse(result.stdout) as Doc
  if (!Array.isArray(doc?.rows)) throw new Error('The collector answered without usage.')
  return doc
}

/** Agents delete old sessions, and the collector keeps their daily totals. Someone coming from the Herdr plugin has
 * those already: they are copied once, before the first scan, and Herdr's own file is left alone. */
export async function adoptHistory(state: string, from = join(homedir(), '.local', 'state', 'herdr-usage')): Promise<void> {
  const own = join(state, 'history.json')
  if (await stat(own).catch(() => null)) return
  await mkdir(dirname(own), { recursive: true, mode: 0o700 })
  await copyFile(join(from, 'history.json'), own).catch(() => {})
}
