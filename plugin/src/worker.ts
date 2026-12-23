import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import { collectHere, collectThere } from './collect'
import type { Glance } from './limits/view'
import { readReport } from './limits/model-runway'
import { openDashboard } from './open'
import { cleanPreferences, PREFERENCES_KEY } from './preferences'
import type { RangeId } from './protocol'
import { messageOf } from './run'
import { Service, type Place, type Working } from './service'

const TICK_MS = 30_000
const RANGES: RangeId[] = ['day', 'week', 'month', 'all']

let stop: (() => void) | undefined

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  // Tests point this at a folder of their own.
  const folder = process.env.ORCA_AGENT_USAGE_STATE || join(homedir(), '.local', 'state', 'orca-agent-usage')
  let shown = ''
  const show = ({ text, tooltip, tone }: Glance) => {
    const next = JSON.stringify([text, tooltip, tone])
    if (next === shown) return
    shown = next
    orca.host.call('statusBar.update', { id: 'limits', text, tooltip, tone }).catch((error) => {
      shown = ''
      orca.log(`Status bar: ${messageOf(error)}`)
    })
  }
  // Several things often change at once, and each view asks again after every notice.
  let notice: ReturnType<typeof setTimeout> | undefined
  const changed = () => {
    notice ??= setTimeout(() => {
      notice = undefined
      orca.panels.post('changed', {})
    }, 100)
  }

  const service = new Service({
    report: readReport,
    collectHere: (preferences) => collectHere(join(folder, 'collector'), preferences),
    collectThere: (host, preferences) => collectThere(host, preferences),
    places: () => placesOf(orca),
    working: () => workingIn(orca),
    changed, show, now: Date.now, log: (message) => orca.log(message)
  }, folder, cleanPreferences(await orca.storage.get(PREFERENCES_KEY)))
  await service.restore()

  // Orca refuses an answer holding `undefined`, a Date or NaN, which JSON leaves out or writes as null.
  const handle = <K extends keyof PluginRequests>(name: K, answer: (input: PluginRequestInput<K>) => Promise<PluginRequestOutput<K>>) =>
    orca.panels.handle(name, async (input) => JSON.parse(JSON.stringify(await answer(input))) as PluginRequestOutput<K>)

  handle('dashboard.read', async (input) => service.read({
    range: RANGES.includes(input?.range) ? input.range : 'week',
    filter: typeof input?.filter === 'string' ? input.filter : null,
    charts: input?.charts === true
  }))
  handle('dashboard.refresh', async () => {
    void service.refresh()
    return null
  })
  handle('dashboard.open', async () => {
    await openDashboard(orca)
    return null
  })
  handle('settings.read', async () => service.settings())
  handle('settings.change', async (input) => {
    const next = cleanPreferences({ ...service.preferences, ...input?.change })
    await orca.storage.set(PREFERENCES_KEY, next as never)
    service.change(next)
    return service.settings()
  })
  handle('project.open', async ({ project }) => {
    const place = service.placeOf(project)
    if (!place) throw new Error('This project is not open in Orca.')
    await orca.host.call('workspace.open', { workspaceId: place.id })
    return null
  })
  handle('agent.show', async ({ terminal }) => {
    await orca.host.call('terminal.focus', { terminalId: terminal })
    return null
  })

  orca.commands.register('open', async () => {
    await openDashboard(orca)
    return null
  })
  orca.commands.register('refresh', async () => {
    await service.refresh()
    return 'Agent Usage is up to date.'
  })
  // Agents change several at a time.
  let agents: ReturnType<typeof setTimeout> | undefined
  orca.events.on('agent.status.changed', () => {
    agents ??= setTimeout(() => {
      agents = undefined
      service.agentsChanged().catch((error) => orca.log(messageOf(error)))
    }, 1_000)
  })

  const tick = () => service.tick().catch((error) => orca.log(messageOf(error)))
  const timer = setInterval(tick, TICK_MS)
  timer.unref() // Orca decides how long the worker runs.
  stop = () => {
    clearInterval(timer)
    clearTimeout(notice)
    clearTimeout(agents)
  }
  void tick()
}

export function deactivate(): void {
  stop?.()
}

const isLocal = ({ hostId }: { hostId: string | null }) => hostId === null || hostId === 'local'

async function placesOf(orca: OrcaWorkerApi): Promise<Place[]> {
  const { workspaces } = await orca.host.call('workspace.list')
  return workspaces.filter(isLocal).map(({ id, path }) => ({ id, path }))
}

/** The agents at work, by the folder of their workspace. Only busy workspaces are asked for theirs. */
async function workingIn(orca: OrcaWorkerApi): Promise<Working> {
  const { workspaces } = await orca.host.call('workspace.list', { includeStatus: true })
  const busy = workspaces.filter((workspace) => workspace.status?.state === 'working')
  const terminals = new Map<string, string[]>()
  let count = 0
  await Promise.all(busy.map(async (workspace) => {
    const { agents } = await orca.host.call('agents.list', { workspaceId: workspace.id }).catch(() => ({ agents: [] }))
    const own = agents.filter(({ state }) => state === 'working')
    count += own.length
    if (isLocal(workspace)) terminals.set(workspace.path, own.flatMap(({ terminalId }) => terminalId ?? []))
  }))
  return { count, terminals }
}
