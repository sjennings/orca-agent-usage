// Orca's central pane shows files, so the dashboard needs one to open. It holds nothing, is listed
// in the repository's own exclude file (which Git never commits), and can be deleted at any time.
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { run } from './run'

export const DASHBOARD_FILE = 'dashboard.agentusage'
const PATTERN = '*.agentusage'
const TIMEOUT_MS = 10_000

export async function openDashboard(orca: OrcaWorkerApi): Promise<void> {
  const context = await orca.host.call('workspace.readContext')
  const { workspaces } = await orca.host.call('workspace.list')
  const workspace = workspaces.find(({ id }) => id === context?.workspaceId)
  if (!workspace || (workspace.hostId !== null && workspace.hostId !== 'local')) {
    throw new Error('Open a workspace on this computer first. The Agent Usage panel in the right sidebar works anywhere.')
  }
  await ensureFile(workspace.path)
  await orca.host.call('editor.open', { workspaceId: workspace.id, path: DASHBOARD_FILE })
}

export async function ensureFile(folder: string): Promise<void> {
  await exclude(folder)
  const file = join(folder, DASHBOARD_FILE)
  if (!(await stat(file).catch(() => null))) await writeFile(file, '{}\n')
}

/** Nothing is changed when Git already ignores the file, or when there is no Git here. */
async function exclude(folder: string): Promise<void> {
  const git = (...args: string[]) => run('git', ['--no-optional-locks', '-C', folder, ...args], { timeout: TIMEOUT_MS })
  // 0: ignored. 1: Git would list it. Anything else: not a repository.
  const isListed = async () => (await git('check-ignore', '-q', '--', DASHBOARD_FILE)).code === 1
  if (!(await isListed().catch(() => false))) return
  const file = resolve(folder, (await git('rev-parse', '--git-path', 'info/exclude')).stdout.trim())
  const before = await readFile(file, 'utf8').catch(() => '')
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${before && !before.endsWith('\n') ? '\n' : ''}${PATTERN}\n`)
}
