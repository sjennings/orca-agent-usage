import { assert, describe, test } from 'orca/testing'
import { cleanPreferences } from '../src/preferences'
import { burningNow, money, projectId, reduce, usageView, type UsageInput } from '../src/usage'
import type { Doc } from '../src/collect'
import { DAY, doc, HOUR, NOW } from './fixtures'

const none = { modelRules: {}, modelPrices: {} }
const app = projectId('\n/srv/work/app')
const view = (docs: { machine: string | null; doc: Doc }[], more: Partial<UsageInput> = {}) => usageView({
  data: reduce(docs, NOW, none), at: NOW, now: NOW, range: 'week', filter: null, claims: [], machines: [], hideNames: false, folders: new Set(), ...more
})
const here = (of: Doc) => [{ machine: null, doc: of }]

const two = doc([{ project: '/srv/work/app', tokens: 3000, cost: 2 }, { project: '/srv/work/site', tokens: 1000, ago: 2 * DAY }], {
  top: [{ agent: 'claude', project: '/srv/work/app', title: 'Fix the login', last: NOW - HOUR, tok: 3000, cost: 2, sub: 0, models: {} }],
  recent: [{ agent: 'claude', project: '/srv/work/app', model: 'claude-opus-5-6', n60: 3, n15: 1, tok60: 3000, cost60: 2, last: NOW - 60_000 }]
})

describe('usage', () => {
  test('sums a range and ranks its projects', () => {
    const usage = view(here(two))
    assert.equal(usage.figures.tokens, '4k')
    assert.deepEqual(usage.projects.map(({ key, share }) => [usage.names[key].name, share]), [['app', '75%'], ['site', '25%']])
    assert.equal(usage.bars.length, 7)
  })
  test('keeps to one project, and still lists the others', () => {
    const usage = view(here(two), { filter: app })
    assert.deepEqual([usage.filter, usage.figures.tokens, usage.projects.length], [app, '3k', 2])
  })
  test('ignores a project it does not know', () => assert.equal(view(here(two), { filter: 'gone' }).filter, null))
  test('says when a range is empty', () => assert.equal(view(here(doc([{ ago: 60 * DAY }]))).empty, 'Nothing ran in the last 7 days.'))
  test('never sends a folder to a view', () => assert.equal(JSON.stringify(view(here(two))).includes('/srv'), false))

  test('hides every name', () => {
    const text = JSON.stringify(view([...here(two), { machine: 'buildbox', doc: two }], { hideNames: true, machines: [{ name: 'buildbox', state: 'read' }] }))
    for (const name of ['"app"', '"site"', 'login', 'buildbox']) assert.equal(text.includes(name), false, name)
  })
  test('offers to open only projects that are workspaces here', () => {
    const { names } = view(here(two), { folders: new Set(['/srv/work/app']) })
    assert.deepEqual(Object.values(names).map(({ name, open }) => [name, open]), [['app', true], ['site', false]])
  })
  test('counts an agent it does not read as other, not as Claude', () => {
    const { models } = view(here(doc([{ tokens: 1000 }, { agent: 'pi', model: 'glm-5', tokens: 500 }])))
    assert.deepEqual(models.map(({ agent, tokens }) => [agent, tokens]), [['claude', '1k'], ['other', '500']])
    assert.match(models[1].rows[0].note!, /^Pi/)
  })
  test('lists machines that did not answer', () => {
    const { quietMachines } = view(here(two), { machines: [{ name: 'nas', state: 'failed' }, { name: 'lab', state: 'read' }] })
    assert.deepEqual(quietMachines, [{ name: 'nas', state: 'unreachable' }, { name: 'lab', state: 'idle' }])
  })
  test('prices another vendor’s model by what the person entered', () => {
    const other = doc([{ model: 'qwen-4', tokens: 2_000_000, cost: 99 }])
    const data = reduce(here(other), NOW, { modelRules: { 'qwen*': 'other' }, modelPrices: { 'qwen*': { in: 0.5, out: 1 } } })
    const usage = usageView({ data, at: NOW, now: NOW, range: 'week', filter: null, claims: [], machines: [], hideNames: false, folders: new Set() })
    assert.equal(usage.models[0].agent, 'other')
    assert.equal(usage.figures.cost, '≈ $1.00')
  })
  test('lists what runs now, with the agents at work', () => {
    const { rows } = burningNow(reduce(here(two), NOW, none), 'claude', () => '2%/h', new Map([['/srv/work/app', ['t1', 't2']]]), NOW)
    assert.deepEqual(rows, [{ project: app, tokens: '3k', perHour: '2%/h', quiet: false, working: 2, terminal: 't1' }])
  })
  test('covers a year of days', () => {
    const { steps, records } = view(here(two)).year
    assert.equal(steps.length, 371)
    assert.deepEqual(records[1], ['Active days', '2 of 3'])
  })
  test('marks estimates and says nothing about no cost', () => {
    assert.deepEqual([money(12.3, 0), money(12.3, 12.3), money(1234, 0), money(0, 0)], ['$12.30', '≈ $12.30', '$1,234', ''])
  })
})

describe('preferences', () => {
  test('leave out what does not belong', () => {
    const { machines, agentsOff, schedule, modelPrices, devcontainers } = cleanPreferences({
      machines: ['nas', '-oProxyCommand=x', 'a b', 'me@lab', 'nas'], agentsOff: ['codex', 'nope'], schedule: [[]], modelPrices: { a: { in: 1 } }
    })
    assert.deepEqual({ machines, agentsOff, schedule, modelPrices, devcontainers }, { machines: ['nas', 'me@lab'], agentsOff: ['codex'], schedule: null, modelPrices: {}, devcontainers: true })
  })
})
