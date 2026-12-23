import { assert, describe, test } from 'orca/testing'
import { parseReport } from '../src/limits/report'
import { emptyHistory } from '../src/limits/history'
import { limitsView } from '../src/limits/view'
import { cleanPreferences } from '../src/preferences'
import type { Dashboard } from '../src/protocol'
import { html } from '../ui/html'
import { charts, glance, rulers, stateWords, valueAt, type Look } from '../ui/limits'
import { periods, priceOf, settingsPage } from '../ui/settings'
import { NOW, REPORT } from './fixtures'

const { claims: _claims, ...limits } = limitsView({
  report: parseReport(REPORT), error: null, history: emptyHistory(), rows: [], preferences: { hidden: [], schedule: null }, now: NOW
}, true)
const dashboard: Dashboard = {
  now: NOW, busy: { limits: false, usage: false, machines: 0 }, working: 0, simple: false, hideNames: false, limits, usage: null, usageError: null
}
const look: Look = { color: () => 'red', name: (project) => project ?? 'Other', picked: null, allCharts: false, columns: 2 }
const count = (text: string, part: string) => text.split(part).length - 1

describe('markup', () => {
  test('escapes everything that is not markup', () => {
    assert.equal(html`<b title="${'"><script>'}">${['a & b', html`<i></i>`, null, false, 0]}</b>`.text, '<b title="&quot;&gt;&lt;script&gt;">a &amp; b<i></i>0</b>')
  })
  test('draws every limit, on the dashboard and in the panel', () => {
    assert.equal(count(rulers(limits, look).text, 'role="meter"'), limits.rulers.length)
    assert.equal(count(glance(limits, true).text, 'role="meter"'), limits.rulers.length)
  })
  test('never writes a broken figure', () => {
    for (const { text } of [rulers(limits, look), glance(limits, true), charts(dashboard, { ...look, allCharts: true })]) {
      assert.equal(/NaN|undefined|Infinity|\[object/.test(text), false)
    }
  })
  test('shows the panel one limit a subscription, its most urgent, until all are wanted', () => {
    const [week, hours] = ['claude/seven_day', 'claude/five_hour'].map((id) => limits.rulers.find((one) => one.id === id)!)
    const both = (level: 'ok' | 'over') => glance({ ...limits, rulers: [week, { ...hours, level }] }, false).text
    assert.deepEqual([both('ok').includes('5 hours'), both('over').includes('5 hours'), both('over').includes('Claude week')], [false, true, false])
    assert.match(both('ok'), /Show 1 more limit</)
  })
  test('puts the picked chart first', () => {
    const drawn = charts(dashboard, { ...look, picked: 'minimax/model:general:7d' }).text
    assert.equal(count(drawn, '<article'), 2)
    assert.equal(drawn.indexOf('MiniMax week') < drawn.indexOf('Codex week'), true)
  })
  test('shows a failed reading beside the older figures', () => {
    assert.match(rulers({ ...limits, error: 'No <network>' }, look).text, /older figures.*No &lt;network&gt;/)
  })
  test('says what is going on', () => {
    assert.equal(stateWords(dashboard), 'Updated just now')
    assert.equal(stateWords({ ...dashboard, busy: { limits: false, usage: true, machines: 2 } }), 'Waiting for 2 machines…')
  })
  test('reads a line between its points', () => assert.equal(valueAt([[0, 0], [10, 50], [20, 50]], 5), 25))
  test('draws every settings page', () => {
    const view = { preferences: cleanPreferences({ machines: ['nas'], modelRules: { 'qwen*': 'other' } }), subscriptions: [{ id: 'claude', name: 'Claude', detail: '' }],
      silent: [], agents: [{ id: 'codex', name: 'Codex', files: '~' }], models: [{ agent: 'claude', model: 'glm', auto: true }], machines: [{ name: 'nas', state: 'Read' }], problem: null }
    for (const tab of ['limits', 'collection', 'models', 'forecast'] as const) assert.equal(/undefined|\[object/.test(settingsPage(view, tab).text), false, tab)
  })
})

describe('what someone types', () => {
  test('active periods', () => {
    assert.deepEqual(periods('13:30-18:00, 9:00 - 12:30', 'Monday'), [[540, 750], [810, 1080]])
    assert.deepEqual(periods(' ', 'Sunday'), [])
    assert.throws(() => periods('18:00-09:00', 'Monday'), /Monday/)
    assert.throws(() => periods('09:00-12:00, 11:00-13:00', 'Monday'), /overlap/)
  })
  test('prices', () => {
    assert.deepEqual(priceOf({ in: '$0,5', cached: '', out: '2' }), { in: 0.5, out: 2 })
    assert.equal(priceOf({ in: '', cached: '', out: '' }), null)
    assert.throws(() => priceOf({ in: '1', cached: '', out: '' }), /input and the output/)
  })
})
