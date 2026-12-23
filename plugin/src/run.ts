import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export type RunResult = { code: number; stdout: string; stderr: string }

/** Where version managers and package managers put programs. An Orca started from the Dock has a short PATH without
 * them. The mise install folders come last: a global npm package has no shim there until `mise reshim` has run. */
export function extraPath(home = homedir()): string[] {
  const node = join(home, '.local', 'share', 'mise', 'installs', 'node')
  return [
    join(home, '.local', 'share', 'mise', 'shims'),
    join(home, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.volta', 'bin'),
    join(node, 'latest', 'bin'),
    join(node, 'lts', 'bin')
  ]
}

export function environment(): NodeJS.ProcessEnv {
  const path = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [...new Set([...path, ...extraPath()])].join(delimiter) }
  // Orca's worker is Electron run as Node. Its own switch must not reach the programs it starts.
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

export class NotFound extends Error {}

/** Resolves with the exit code, whatever it is. Rejects when the program cannot start (`NotFound`) or runs too long. */
export function run(
  program: string,
  args: string[],
  { timeout, signal, env = {} }: { timeout: number; signal?: AbortSignal; env?: Record<string, string> }
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      program, args,
      { env: { ...environment(), ...env }, timeout, signal, maxBuffer: 128 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr })
        if (typeof error.code === 'number') return resolve({ code: error.code, stdout, stderr })
        if (error.code === 'ENOENT') return reject(new NotFound(`${program} was not found on this computer.`))
        if (error.killed && !signal?.aborted) {
          return reject(new Error(`${program} did not finish within ${Math.round(timeout / 1000)} seconds.`))
        }
        reject(error)
      }
    )
  })
}

/** Runs a script with the person's Node, or with Orca's own when there is none. */
export async function runNode(args: string[], options: { timeout: number; signal?: AbortSignal }): Promise<RunResult> {
  try {
    return await run('node', args, options)
  } catch (error) {
    if (!(error instanceof NotFound)) throw error
    return run(process.execPath, args, { ...options, env: { ELECTRON_RUN_AS_NODE: '1' } })
  }
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What a failed program said: the last line of its error output that says anything. */
export function complaint({ code, stderr }: RunResult, program: string): string {
  return stderr.trim().split('\n').pop()?.trim() || `${program} stopped with exit code ${code}.`
}
