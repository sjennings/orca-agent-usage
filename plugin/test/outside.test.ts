// The parts that leave the process, against programs and folders made for the test.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, describe, mockHost, mountWorker, test } from 'orca/testing'
import { adoptHistory, collectHere, collectThere, flags } from '../src/collect'
import { readReport } from '../src/limits/model-runway'
import { DASHBOARD_FILE, ensureFile } from '../src/open'
import * as worker from '../src/worker'
import { folder, iso, put, REPORT } from './fixtures'

const scan = { agentsOff: [], devcontainers: false }
const saved = { ...process.env }
let home = ''

const session = (cwd: string) => JSON.stringify({
  type: 'assistant', timestamp: iso(Date.now() - 60_000), cwd, sessionId: 's1', requestId: 'r1', uuid: 'u1',
  message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-6', content: [], usage: { input_tokens: 1200, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }
}) + '\n'

/** REPORT, moved to the real clock. */
const current = () => {
  const by = Date.now() - Date.parse(REPORT.generatedAt)
  return JSON.stringify(REPORT, (_key, value) => (typeof value === 'string' && /^\d{4}-.*Z$/.test(value) ? iso(Date.parse(value) + by) : value))
}

beforeEach(async () => {
  home = await folder()
  await put(join(home, '.claude/projects/-work-app/s1.jsonl'), session('/srv/work/app'))
  await put(join(home, 'report.json'), current())
  await put(join(home, 'bin/model-runway'), `#!/bin/sh\necho "$@" > "$HOME/asked"\ncat "$HOME/report.json"\n`, 0o755)
  // A version manager's own `node` looks for its settings in the home it is given.
  await symlink(process.execPath, join(home, 'bin/node'))
  Object.assign(process.env, { HOME: home, PATH: `${join(home, 'bin')}:${saved.PATH}`, ORCA_AGENT_USAGE_STATE: join(home, 'state') })
})
afterEach(() => { process.env = { ...saved } })

describe('model-runway', () => {
  test('is asked for every window, and never to renew a credential', async () => {
    assert.equal((await readReport()).limits.length, 11)
    assert.equal((await readFile(join(home, 'asked'), 'utf8')).trim(), '--json --full --no-credential-refresh --max-age 4m')
  })
  test('is still read when it stops with an error after answering', async () => {
    await put(join(home, 'bin/model-runway'), '#!/bin/sh\ncat "$HOME/report.json"\nexit 3\n', 0o755)
    assert.equal((await readReport()).limits.length, 11)
  })
  test('says what went wrong', async () => {
    await put(join(home, 'bin/model-runway'), '#!/bin/sh\necho "no providers set up" >&2\nexit 1\n', 0o755)
    await assert.rejects(readReport(), /no providers set up/)
    await assert.rejects(readReport({ command: '/nowhere/model-runway' }), /Check the model-runway path/)
  })
})

describe('the collector', () => {
  test('never reads a limit and leaves out what is off', () => {
    assert.deepEqual(flags({ agentsOff: ['codex'], devcontainers: false }), ['--no-quotas', '--no-devcontainers', '--no-codex'])
  })
  test('reads the sessions on this computer', async () => {
    const { rows } = await collectHere(join(home, 'state'), scan)
    assert.deepEqual(rows.map(({ agent, project, in: input }) => [agent, project, input]), [['claude', '/srv/work/app', 1200]])
  })
  test('takes over Herdr’s history once, and leaves it as it was', async () => {
    const from = join(home, 'herdr')
    await put(join(from, 'history.json'), 'theirs')
    await adoptHistory(join(home, 'own'), from)
    await put(join(from, 'history.json'), 'newer')
    await adoptHistory(join(home, 'own'), from)
    assert.equal(await readFile(join(home, 'own/history.json'), 'utf8'), 'theirs')
  })
  test('copies itself to another machine once, then runs there', async () => {
    const far = join(home, 'far')
    await put(join(far, '.claude/projects/-srv/s1.jsonl'), session('/srv/work/it’s here'))
    // Stands in for ssh: runs the last argument with a shell, in the other home, where a real one starts.
    await put(join(home, 'bin/ssh'), `#!/bin/sh\necho x >> "${home}/calls"\nfor last; do :; done\ncd "${far}"\nHOME="${far}" exec sh -c "$last"\n`, 0o755)
    const calls = async () => (await readFile(join(home, 'calls'), 'utf8')).split('\n').length - 1
    assert.equal((await collectThere('nas', scan)).rows[0].project, '/srv/work/it’s here')
    const first = await calls()
    await collectThere('nas', scan)
    assert.equal(await calls(), first + 1)
  })
})

describe('the dashboard’s file', () => {
  test('is never listed by Git, and is hidden once', async () => {
    const repo = join(home, 'repo')
    await mkdir(repo)
    execFileSync('git', ['init', '-q', repo])
    await ensureFile(repo)
    await ensureFile(repo)
    assert.equal(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' }), '')
    assert.equal((await readFile(join(repo, '.git/info/exclude'), 'utf8')).split('*.agentusage').length, 2)
  })
  test('works in a folder without Git', async () => {
    await ensureFile(home)
    assert.equal(await readFile(join(home, DASHBOARD_FILE), 'utf8'), '{}\n')
  })
})

describe('the worker', () => {
  const place = (hostId: string | null) => ({ id: 'w1', kind: 'folder', name: 'app', path: home, branch: null, hostId, status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: null } })
  const host = (hostId: string | null = 'local') => mockHost({
    results: {
      'workspace.list': { workspaces: [place(hostId)], truncated: false },
      'workspace.readContext': { workspaceId: 'w1', branch: '', displayName: 'app', terminals: [] },
      'agents.list': { agents: [{ terminalId: 't1', title: null, agent: 'claude', state: 'working', stateStartedAt: 0 }] },
      'editor.open': { opened: true }, 'terminal.focus': { focused: true }, 'statusBar.update': { ok: true }
    }
  })
  const until = async (done: () => unknown) => { for (let i = 0; i < 400 && !(await done()); i++) await new Promise((resolve) => setTimeout(resolve, 25)) }
  const question = { range: 'week', filter: null, charts: true } as const

  test('answers a view with limits and usage, in JSON', async () => {
    const running = await mountWorker(worker, { host: host() })
    await until(async () => (await running.request('dashboard.read', question)).usage && (await running.request('dashboard.read', question)).limits.at)
    const answer = await running.request('dashboard.read', question)
    assert.deepEqual(answer, JSON.parse(JSON.stringify(answer)))
    assert.deepEqual([answer.usage?.figures.tokens, answer.working, answer.limits.error], ['1.5k', 1, null])
    assert.match(JSON.stringify(running.host.callsOf('statusBar.update').at(-1)), /Codex week 95%/)
    assert.deepEqual(running.refusals, [])
    await running.deactivate()
  })
  test('opens the dashboard in the focused workspace', async () => {
    const running = await mountWorker(worker, { host: host() })
    await running.command('open')
    assert.deepEqual(running.host.callsOf('editor.open'), [{ workspaceId: 'w1', path: DASHBOARD_FILE }])
    await running.deactivate()
  })
  test('explains why it cannot open on another computer', async () => {
    const running = await mountWorker(worker, { host: host('ssh:nas') })
    await assert.rejects(running.command('open'), /right sidebar/)
    await running.deactivate()
  })
  test('keeps what the person sets, and nothing that is not a setting', async () => {
    const running = await mountWorker(worker, { host: host() })
    const { preferences } = await running.request('settings.change', { change: { hideNames: true, machines: ['-x'], extra: 1 } as never })
    assert.deepEqual([preferences.hideNames, preferences.machines, 'extra' in preferences], [true, [], false])
    assert.equal((running.host.data().storage.preferences as { hideNames: boolean }).hideNames, true)
    await running.deactivate()
  })
})
