import { join } from 'node:path'
import { assert, describe, test } from 'orca/testing'
import type { Doc } from '../src/collect'
import { parseReport, type Report } from '../src/limits/report'
import type { Glance } from '../src/limits/view'
import { cleanPreferences, type Preferences } from '../src/preferences'
import { Service, type Sources } from '../src/service'
import { projectId } from '../src/usage'
import { DAY, doc, folder, NOW, REPORT } from './fixtures'

const report = parseReport(REPORT)
const QUESTION = { range: 'week', filter: null, charts: true } as const
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

async function start(more: Partial<Sources> = {}, preferences: Partial<Preferences> = {}, at?: string) {
  const calls = { report: 0, here: 0, there: [] as string[] }
  const clock = { now: NOW }
  const shown: Glance[] = []
  const service = new Service({
    report: async () => { calls.report++; return report },
    collectHere: async () => { calls.here++; return doc([{}]) },
    collectThere: async (host) => { calls.there.push(host); return doc([{ project: '/srv/work/far' }]) },
    places: async () => [{ id: 'w1', path: '/srv/work/app' }],
    working: async () => ({ count: 1, terminals: new Map([['/srv/work/app', ['t1']]]) }),
    changed: () => {}, show: (glance) => shown.push(glance), log: () => {}, now: () => clock.now, ...more
  }, at ?? join(await folder(), 'state'), cleanPreferences(preferences))
  await service.restore()
  return { service, calls, clock, shown }
}

describe('the service', () => {
  test('reads limits by itself, and sessions only for an open view', async () => {
    const { service, calls, shown } = await start()
    await service.tick()
    assert.deepEqual([calls.report, calls.here], [1, 0])
    assert.match(shown.at(-1)!.text, /^Codex week/)
    await service.read(QUESTION)
    await settle()
    assert.equal(calls.here, 1)
  })
  test('answers at once, and in full once the readings are in', async () => {
    const { service } = await start()
    const first = await service.read(QUESTION)
    assert.deepEqual([first.usage, first.busy.usage, first.limits.at], [null, true, null])
    await settle()
    const next = await service.read(QUESTION)
    assert.equal(next.usage?.projects.length, 1)
    assert.equal(next.limits.charts.find(({ id }) => id === 'claude/seven_day')?.split, true)
    assert.equal(next.working, 1)
  })
  test('reads again when due, sooner while an agent works', async () => {
    const { service, calls, clock } = await start()
    await service.read(QUESTION)
    await settle()
    clock.now += 60_000
    await service.read(QUESTION)
    assert.equal(calls.here, 1)
    clock.now += 61_000
    await service.read(QUESTION)
    await settle()
    assert.deepEqual([calls.here, calls.report], [2, 1])
  })
  test('keeps the last limits when a reading fails, and says why', async () => {
    const answers: (() => Promise<Report>)[] = [async () => report, async () => { throw new Error('No network') }]
    const { service } = await start({ report: () => answers.shift()!() })
    await service.readLimits(false)
    await service.readLimits(false)
    const { limits } = await service.read(QUESTION)
    assert.equal(limits.error, 'No network')
    assert.equal(limits.rulers.length > 0, true)
  })
  test('shows this computer while another machine is still answering', async () => {
    let answer: (doc: Doc) => void = () => {}
    const { service } = await start({ collectThere: () => new Promise((resolve) => { answer = resolve }) }, { machines: ['nas'] })
    await service.read(QUESTION)
    await settle()
    const partial = await service.read(QUESTION)
    assert.deepEqual([partial.busy.machines, partial.usage?.machines.length], [1, 1])
    answer(doc([{ project: '/srv/work/far' }]))
    await settle()
    const full = await service.read(QUESTION)
    assert.deepEqual([full.busy.machines, full.usage?.machines.map(({ name }) => name)], [0, ['This computer', 'nas']])
  })
  test('goes on without a machine that fails', async () => {
    const { service } = await start({ collectThere: async () => { throw new Error('Connection refused') } }, { machines: ['nas'] })
    await service.collect()
    const { usage } = await service.read(QUESTION)
    assert.deepEqual(usage?.quietMachines, [{ name: 'nas', state: 'unreachable' }])
    assert.equal(service.settings().machines[0].state, 'Connection refused')
  })
  test('drops the answer to a scan made under other settings', async () => {
    let answer: (doc: Doc) => void = () => {}
    const { service } = await start({ collectHere: () => new Promise((resolve) => { answer = resolve }) })
    const scan = service.collect()
    service.change(cleanPreferences({ simple: true }))
    answer(doc([{}]))
    await scan
    service.change(cleanPreferences({}))
    assert.equal((await service.read(QUESTION)).usage, null)
  })
  test('reads no session in simple mode, also when asked to refresh', async () => {
    const { service, calls } = await start({}, { simple: true })
    await service.refresh()
    const { usage, limits } = await service.read(QUESTION)
    assert.deepEqual([calls.here, usage, limits.charts.length], [0, null, 0])
    assert.equal(limits.rulers.length > 0, true)
  })
  test('starts with what the last run knew', async () => {
    const at = join(await folder(), 'state')
    const first = await start({}, {}, at)
    await first.service.refresh()
    const { service, calls } = await start({}, {}, at)
    const { usage, limits } = await service.read(QUESTION)
    assert.deepEqual([calls.here, usage?.projects.length, limits.rulers.length > 0], [0, 1, true])
  })
  test('finds the workspace of a project', async () => {
    const { service } = await start()
    await service.read(QUESTION)
    await settle()
    assert.equal(service.placeOf(projectId('\n/srv/work/app'))?.id, 'w1')
    assert.equal(service.placeOf('nothing'), null)
  })
  test('stays far under what Orca lets an answer hold', async () => {
    const rows = Array.from({ length: 6000 }, (_, i) => ({ project: `/srv/work/p${i % 150}`, ago: (i % 300) * DAY + i * 1000, model: `claude-opus-5-${i % 9}` }))
    const { service } = await start({ collectHere: async () => doc(rows) })
    await service.refresh()
    const answer = await service.read({ ...QUESTION, range: 'all' })
    let objects = 0
    JSON.stringify(answer, (_key, value) => { if (value && typeof value === 'object') objects++; return value })
    assert.equal(objects < 8_000, true, `${objects} objects`)
    assert.equal(JSON.stringify(answer).length < 700_000, true)
  })
})
