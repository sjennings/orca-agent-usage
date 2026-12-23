import { assert, describe, test } from 'orca/testing'
import { emptyHistory, readHistory, record } from '../src/limits/history'
import { parseReport, type Limit } from '../src/limits/report'
import { glance, limitsView, type LimitsInput, type UsageRow } from '../src/limits/view'
import { DAY, HOUR, NOW, REPORT } from './fixtures'

const report = parseReport(REPORT)
const limit = (id: string) => report.limits.find((one) => one.id === id)!
const input = (more: Partial<LimitsInput> = {}): LimitsInput =>
  ({ report, error: null, history: emptyHistory(), rows: [], preferences: { hidden: [], schedule: null }, now: NOW, ...more })

describe('model-runway’s report', () => {
  test('names every limit after its subscription and length', () => {
    assert.deepEqual(report.limits.map(({ label, subscription, main }) => `${label} | ${subscription}${main ? ' | main' : ''}`), [
      'Claude week | claude | main', 'Claude 5 hours | claude', 'Fable week | claude:fable | main', 'Codex week | codex | main',
      'Gemini week | agy:gemini | main', 'Gemini 5 hours | agy:gemini', 'Antigravity Claude/GPT week | agy:claude_gpt | main',
      'Z.AI MCP month | zai:mcp | main', 'Kimi month | kimi | main', 'MiniMax week | minimax | main', 'MiniMax 4 hours | minimax'
    ])
  })
  test('counts what is used, also where only the rest is reported', () => assert.equal(limit('codex/weekly').pct, 95))
  test('dates a reading by when the provider was read', () => assert.equal(limit('codex/weekly').at, NOW - 8 * HOUR))
  test('gives a month without a start the calendar month before its reset', () => {
    assert.equal(new Date(limit('zai/mcp_month').start!).toISOString(), '2027-02-28T12:00:00.000Z')
  })
  test('says why a provider has no limit', () => {
    assert.deepEqual(report.silent.map(({ name, reason }) => `${name}: ${reason}`), ['DeepSeek: Pay as you go, $27.22 left', 'Grok: Sign in again'])
  })
  test('refuses what is no report', () => assert.throws(() => parseReport({ error: 'no' }), /list of providers/))
})

describe('the history of readings', () => {
  const at = (pct: number, ago: number, resets = NOW + 4 * DAY): Limit => ({ ...limit('claude/seven_day'), pct, at: NOW - ago, resets })
  const after = (...limits: Limit[]) => limits.reduce((history, one) => record(history, [one], one.at), emptyHistory()).windows['claude/seven_day']

  test('keeps a trail and the last 90 minutes', () => {
    const past = after(at(10, 3 * HOUR), at(12, HOUR), at(12, HOUR / 2), at(15, 0))
    assert.deepEqual(past.trail.map(([, pct]) => pct), [10, 12, 15])
    assert.deepEqual(past.samples.map(([, pct]) => pct), [12, 12, 15])
  })
  test('ignores a cached reading it already has', () => assert.equal(after(at(10, HOUR), at(10, HOUR)).samples.length, 1))
  test('closes a window when the next one begins', () => {
    const past = after(at(80, 2 * HOUR, NOW - HOUR), at(1, 0, NOW - HOUR + 7 * DAY))
    assert.deepEqual(past.earlier, [{ resets: NOW - HOUR, peak: 80 }])
    assert.equal(past.trail.length, 1)
  })
  test('makes no week of a window that has not opened', () => {
    assert.deepEqual(after(at(0, 5 * HOUR, NOW + 2 * DAY), at(0, 0, NOW + 3 * DAY)).earlier, [])
  })
  test('marks a limit the provider set back', () => {
    const past = after(at(50, HOUR), at(20, 0))
    assert.deepEqual(past.restarts, [[NOW, 20]])
    assert.deepEqual([past.peak, past.samples.length], [50, 1])
  })
  test('leaves out short windows and those without a reset', () => {
    assert.deepEqual(Object.keys(record(emptyHistory(), report.limits, NOW).windows).filter((id) => /hour|5h|4h|claude_gpt/.test(id)), [])
  })
  test('survives a file that is something else', () => {
    assert.deepEqual(readHistory({ v: 1, windows: { a: { pct: 'x' } } }), emptyHistory())
    assert.deepEqual(readHistory(null), emptyHistory())
  })
})

describe('the limits on the dashboard', () => {
  const rows: UsageRow[] = [
    { a: 'claude', model: 'claude-opus-5-6', t: NOW - 2 * HOUR, day: 0, p: 'app', T: 100, cost: 3, est: 0 },
    { a: 'claude', model: 'claude-fable-5-2', t: NOW - 2 * HOUR, day: 0, p: 'site', T: 100, cost: 1, est: 0 },
    { a: 'codex', model: 'gpt-5.5', t: NOW - 2 * HOUR, day: 0, p: 'api', T: 100, cost: 1, est: 1 }
  ]
  const view = limitsView(input({ rows }), true)
  const ruler = (id: string) => view.rulers.find((one) => one.id === id)!

  test('says what comes first, the most urgent first', () => {
    assert.equal(view.verdicts.length, 3)
    assert.equal(view.verdicts[0].id, 'codex/weekly')
    assert.match(view.verdicts[0].one, /^Codex runs dry /)
  })
  test('splits a limit among the projects that used it', () => {
    const points = (id: string) => ruler(id).segments?.map(({ project, points }) => [project, Math.round(points * 100) / 100])
    assert.deepEqual(points('claude/seven_day'), [['app', 26.25], ['site', 8.75]])
    assert.deepEqual(points('claude/model:fable'), [['site', 17]])
  })
  test('makes no split up where sessions do not show one', () => {
    for (const id of ['kimi/month_total', 'claude/five_hour', 'agy/gemini_weekly']) assert.equal(ruler(id).segments, null)
  })
  test('lists a window that opens with the first use apart', () => assert.deepEqual(view.unopened, ['Antigravity Claude/GPT week']))
  test('shows an old reading as old, without a surge', () => {
    assert.deepEqual([ruler('codex/weekly').old, ruler('codex/weekly').age, ruler('codex/weekly').surge], [true, 'read 8h ago', null])
  })
  test('draws one chart a subscription, never of a short window', () => {
    assert.deepEqual(view.charts.map(({ id }) => id).sort(), ['agy/gemini_weekly', 'claude/model:fable', 'claude/seven_day', 'codex/weekly', 'kimi/month_total', 'minimax/model:general:7d', 'zai/mcp_month'])
  })
  test('draws each chart from the window’s start to the reading', () => {
    for (const { id, times, tops, start, end, now, pct, even } of view.charts) {
      assert.equal(end > now && start < now, true)
      assert.equal(times.length, tops[0].length)
      // What ran since an old reading is added to it.
      if (id === 'codex/weekly') assert.equal(tops.at(-1)!.at(-1)! >= pct, true)
      else assert.equal(Math.abs(tops.at(-1)!.at(-1)! - pct) < 0.02, true)
      assert.equal(Math.round(even.at(-1)![1]), 100)
    }
  })
  test('waits for a reading once a window is over', () => {
    const later = limitsView(input({ now: NOW + 4.5 * DAY }), true)
    assert.equal(later.waiting.includes('Claude week'), true)
    assert.equal(later.rulers.some(({ id }) => id === 'claude/seven_day'), false)
  })
  test('shows a surge that would empty the limit soon', () => {
    const one: Limit = { ...limit('claude/seven_day'), pct: 80, at: NOW }
    const history = [[40, 60], [60, 30], [80, 0]].reduce((all, [pct, ago]) => record(all, [{ ...one, pct, at: NOW - ago * 60_000 }], NOW), emptyHistory())
    const surging = limitsView(input({ report: { at: NOW, limits: [one], silent: [] }, history }), true)
    assert.equal(surging.rulers[0].surge, '40%/h')
    assert.equal(surging.charts[0].surge!.at(-1)![1], 100)
  })
  test('forecasts over the active hours alone', () => {
    const weekdays = [...Array(5).fill([[540, 1020]]), [], []] as [number, number][][]
    const scheduled = limitsView(input({ preferences: { hidden: [], schedule: weekdays } }), true)
    assert.notEqual(Math.round(scheduled.rulers[0].even), Math.round(ruler('claude/seven_day').even))
    assert.equal(scheduled.charts.every(({ even }) => Math.round(even.at(-1)![1]) === 100), true)
  })
  test('leaves out hidden subscriptions, and says when that is all of them', () => {
    const all = [...new Set(report.limits.map(({ subscription }) => subscription))]
    assert.equal(limitsView(input({ preferences: { hidden: ['claude'], schedule: null } }), true).rulers.some(({ provider, label }) => provider === 'claude' && label !== 'Fable week'), false)
    assert.equal(limitsView(input({ preferences: { hidden: all, schedule: null } }), true).allHidden, true)
  })
})

describe('the status bar', () => {
  test('names the limit to watch and lists the rest', () => {
    const { text, tooltip, tone } = glance(input())
    assert.match(text, /^Codex week 95%/)
    assert.match(tooltip, /Claude week 35%/)
    assert.equal(tone, 'danger')
    assert.equal(text.length <= 64 && tooltip.length <= 256, true)
  })
  test('stays calm while everything lasts', () => {
    assert.equal(glance(input({ report: { at: NOW, limits: [{ ...limit('claude/seven_day'), pct: 5 }], silent: [] } })).tone, 'neutral')
  })
  test('looks past a limit that is dry already', () => {
    const limits = [{ ...limit('kimi/month_total'), pct: 100 }, limit('claude/seven_day')]
    assert.match(glance(input({ report: { at: NOW, limits, silent: [] } })).text, /^Claude week 35%.*, 1 dry$/)
  })
  test('says why there is nothing', () => {
    assert.match(glance(input({ report: null, error: 'model-runway was not found.' })).tooltip, /was not found/)
  })
})

describe('a limit no session explains', () => {
  test('is drawn straight between its readings, and says since when there are any', () => {
    const one: Limit = { ...limit('minimax/model:general:7d'), pct: 21, at: NOW }
    const history = record(record(emptyHistory(), [{ ...one, pct: 9, at: NOW - DAY }], NOW), [one], NOW)
    const [chart] = limitsView(input({ report: { at: NOW, limits: [one], silent: [] }, history }), true).charts
    assert.deepEqual(chart.tops, [[0, 9, 21]])
    assert.deepEqual([chart.split, chart.since], [false, 'readings since 21 Dec 12:00'])
  })
})

describe('days beyond the week', () => {
  test('are named by their date', () => {
    const { rulers, verdicts } = limitsView(input({ report: { at: NOW, silent: [], limits: [
      { ...limit('zai/mcp_month'), start: NOW - 10 * DAY, resets: NOW + 20 * DAY, windowMs: 30 * DAY, pct: 50, at: NOW }] } }), false)
    assert.equal(rulers[0].resets, '11 Jan 12:00')
    assert.match(rulers[0].dry!, /^\d+ (Dec|Jan) /)
    assert.match(verdicts[0].one, /runs dry ~\d+ (Dec|Jan)\.$/)
  })
})
