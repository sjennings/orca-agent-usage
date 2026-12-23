import type { Preferences } from '../src/preferences'
import type { Chart, Dashboard, RangeId, SettingsView } from '../src/protocol'
import { html, icon, type Markup } from './html'
import { charts, glance, rulers, stateWords, usedPoints, valueAt, verdicts, type Look } from './limits'
import { DAYS, periods, priceOf, settingsPage, type Tab } from './settings'
import { earlier, RANGES, usageSection, type Folds } from './usage'

const COLORS = 6
const ASK_EVERY_MS = 30_000
const HOUR_MS = 3_600_000
const isPanel = document.body.dataset.view === 'panel'
const [view, sheet, tip, said] = ['view', 'settings', 'tip', 'said'].map((id) => document.getElementById(id) as HTMLElement)

let answer: Dashboard | undefined
let failure = ''
let range: RangeId = 'week'
let filter: string | null = null
let picked: string | null = null
let allCharts = false
let allLimits = false
const folds: Folds = { shut: new Set(), allProjects: false }
/** Rises with every question, so an answer to an earlier one is dropped. */
let asked = 0

// ---- drawing

function look(): Look {
  const { usage } = answer!
  return {
    color: (project) => {
      const i = project ? usage?.colors.indexOf(project) ?? -1 : -1
      return i >= 0 && i < COLORS ? `var(--project-${i})` : 'var(--rest)'
    },
    name: (project) => (project === null ? 'Other projects' : usage?.names[project]?.name ?? 'Unknown project'),
    picked, allCharts, columns: innerWidth >= 1200 ? 3 : innerWidth >= 900 ? 2 : 1
  }
}

function header(dashboard: Dashboard): Markup {
  const { working, hideNames, busy } = dashboard
  const button = (name: string, label: string, content: Markup, on?: boolean) => html`<button class="icon-button" data-do="${name}" data-focus="${name}"
    aria-label="${label}" data-tip="${label}" ${on === undefined ? '' : html`aria-pressed="${on ? 'true' : 'false'}"`}>${content}</button>`
  return html`<header class="top">
    ${!isPanel && html`<h1>Agent Usage</h1>`}
    ${working > 0 && html`<span class="muted"><i class="pulse"></i> ${working}${!isPanel && (working === 1 ? ' agent' : ' agents')} working</span>`}
    <span class="gap"></span>
    <span class="dim name">${stateWords(dashboard)}</span>
    <span class="${(busy.limits || busy.usage) && 'spin'}">${button('refresh', 'Refresh (R)', icon('refresh'))}</span>
    ${!isPanel && html`<button data-do="names" data-focus="names" aria-pressed="${hideNames ? 'true' : 'false'}">${hideNames ? 'Show names' : 'Hide names'}</button>`}
    ${isPanel && button('open', 'Open the dashboard', icon('expand'))}
    ${button('settings', 'Settings', icon('settings'))}
  </header>`
}

function draw(): void {
  if (!answer) {
    if (failure) replace(view, html`<p class="problem" role="alert">${failure} <button class="link" data-do="retry">Try again</button></p>`)
    return
  }
  const dashboard = answer
  const { limits } = dashboard
  const now = look()
  replace(view, html`${header(dashboard)}
    ${failure && html`<p class="problem" role="alert">${failure}</p>`}
    ${isPanel ? html`${verdicts(limits, 1)}${glance(limits, allLimits)}`
      : html`${verdicts(limits)}${rulers(limits, now)}${charts(dashboard, now)}${!dashboard.simple && earlier(dashboard)}`}
    ${usageSection(dashboard, range, now, folds)}`)
  hover(null)
}

/** Draws again without losing the person's place: what has the focus and how far lists are scrolled. */
function replace(root: HTMLElement, markup: Markup): void {
  const focus = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focus : undefined
  const scrolled = new Map([...root.querySelectorAll<HTMLElement>('[data-scroll]')].map((list) => [list.dataset.scroll, [list.scrollTop, list.scrollLeft]]))
  const open = new Set([...root.querySelectorAll<HTMLElement>('details[open]')].map((details) => details.dataset.key))
  root.innerHTML = markup.text
  for (const list of root.querySelectorAll<HTMLElement>('[data-scroll]')) {
    const [top, left] = scrolled.get(list.dataset.scroll) ?? [0, 0]
    list.scrollTop = top
    list.scrollLeft = left
  }
  for (const details of root.querySelectorAll<HTMLDetailsElement>('details')) details.open = open.has(details.dataset.key)
  if (focus) root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true })
}

// ---- the worker

async function ask(): Promise<void> {
  const question = ++asked
  try {
    const next = await orca.plugin.request('dashboard.read', { range, filter, charts: !isPanel })
    if (question !== asked) return
    answer = next
    failure = ''
  } catch (error) {
    if (question !== asked) return
    failure = `Agent Usage did not answer. ${(error as Error).message}`
  }
  draw()
}

function tell(message: string): void {
  said.textContent = message
}

// ---- settings

let settings: SettingsView | undefined
let tab: Tab = 'limits'
let before: HTMLElement | null = null

const drawSettings = () => {
  if (settings) replace(sheet, settingsPage(settings, tab))
}

/** Said above the page, which keeps what the person typed. */
function wrong(message: string): void {
  const line = sheet.querySelector<HTMLElement>('#wrong')
  if (!line) return
  line.textContent = message
  line.hidden = !message
}

async function openSettings(at: Tab = 'limits'): Promise<void> {
  tab = at
  before = document.activeElement as HTMLElement | null
  settings = await orca.plugin.request('settings.read', {})
  sheet.hidden = false
  view.inert = true
  drawSettings()
  sheet.querySelector<HTMLElement>(`[data-focus="tab-${tab}"]`)?.focus()
}

function closeSettings(): void {
  sheet.hidden = true
  sheet.textContent = ''
  view.inert = false
  const focus = before?.dataset.focus
  ;(focus ? view.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`) : null)?.focus()
}

async function change(change: Partial<Preferences>): Promise<void> {
  settings = await orca.plugin.request('settings.change', { change })
  if (!sheet.hidden) drawSettings()
  await ask()
}

const flipped = (list: string[], id: string) => (list.includes(id) ? list.filter((one) => one !== id) : [...list, id])

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(map).filter(([one]) => one.toLowerCase() !== key.toLowerCase()))
}

async function submit(form: HTMLFormElement): Promise<void> {
  const { preferences } = settings!
  const field = (name: string) => String(new FormData(form).get(name) ?? '')
  const { form: kind, id = '' } = form.dataset
  if (kind === 'command') return change({ command: field('command') })
  if (kind === 'machine') {
    const host = field('machine').trim()
    await change({ machines: [...preferences.machines, host] })
    if (!settings!.preferences.machines.includes(host)) throw new Error('Enter a host name or an alias from your SSH config.')
    return
  }
  if (kind === 'schedule') {
    const schedule = DAYS.map((day, i) => periods(field(`day-${i}`), day))
    if (!schedule.some((day) => day.length)) throw new Error('Keep at least one active period in the week.')
    const usual = schedule.every((day) => JSON.stringify(day) === '[[480,1440]]')
    return change({ schedule: usual ? null : schedule })
  }
  if (kind === 'pattern') {
    const pattern = field('pattern').trim()
    if (!pattern || /^\**$/.test(pattern)) throw new Error('Enter a model’s name or a pattern with *, such as qwen*.')
    return change({ modelRules: { ...without(preferences.modelRules, pattern), [pattern]: 'other' } })
  }
  const price = priceOf({ in: field('in'), cached: field('cached'), out: field('out') })
  const rule = field('rule')
  const modelRules = without(preferences.modelRules, id)
  const modelPrices = without(preferences.modelPrices, id)
  if (rule === 'other' || rule === 'agent') modelRules[id] = rule
  if (price) modelPrices[id] = price
  return change({ modelRules, modelPrices })
}

// ---- what the person does

const pick = (project: string | null) => {
  filter = project === filter ? null : project
  return ask()
}
const choose = (next: RangeId) => {
  range = next
  void orca.storage.set('range', next).catch(() => {})
  return ask()
}
const flipNames = () => change({ hideNames: !answer?.hideNames })

const ACTIONS: Record<string, (data: DOMStringMap) => unknown> = {
  refresh: () => orca.plugin.request('dashboard.refresh', {}),
  retry: ask,
  open: () => orca.plugin.request('dashboard.open', {}),
  names: flipNames,
  settings: ({ tab: at }) => openSettings(at as Tab | undefined),
  'close-settings': closeSettings,
  tab: ({ id }) => { tab = id as Tab; drawSettings() },
  range: ({ id }) => choose(id as RangeId),
  filter: ({ id }) => pick(id || null),
  chart: ({ id }) => { picked = id ?? null; draw() },
  'all-charts': () => { allCharts = !allCharts; draw() },
  'all-limits': () => { allLimits = !allLimits; draw() },
  'all-projects': () => { folds.allProjects = !folds.allProjects; draw() },
  fold: ({ id = '' }) => { if (!folds.shut.delete(id)) folds.shut.add(id); draw() },
  project: ({ id = '' }) => orca.plugin.request('project.open', { project: id }),
  agent: ({ id = '' }) => orca.plugin.request('agent.show', { terminal: id }),
  'remove-machine': ({ id = '' }) => change({ machines: settings!.preferences.machines.filter((name) => name !== id) }),
  'reset-schedule': () => change({ schedule: null }),
  'copy-monday': () => {
    const day = (i: number) => sheet.querySelector<HTMLInputElement>(`[name="day-${i}"]`)!
    for (const i of [1, 2, 3, 4]) day(i).value = day(0).value
  }
}

/** Runs what was asked for, and says why when it did not work. */
async function act(run: () => unknown): Promise<void> {
  try {
    tell('')
    wrong('')
    await run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (sheet.hidden) tell(message)
    else wrong(message)
  }
}

document.addEventListener('click', ({ target }) => {
  const at = (target as Element).closest<HTMLElement>('[data-do]')
  if (at) void act(() => ACTIONS[at.dataset.do!]?.(at.dataset))
})

document.addEventListener('change', ({ target }) => {
  const { set, id = '' } = (target as HTMLElement).dataset
  if (!set || !settings) return
  const on = (target as HTMLInputElement).checked
  const { hidden, agentsOff } = settings.preferences
  void act(() => change(set === 'hidden' ? { hidden: flipped(hidden, id) } : set === 'agentsOff' ? { agentsOff: flipped(agentsOff, id) } : { [set]: on }))
})

document.addEventListener('submit', (event) => {
  event.preventDefault()
  void act(() => submit(event.target as HTMLFormElement))
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !sheet.hidden) return keepInside(event)
  if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Escape') {
    if (!sheet.hidden) closeSettings()
    else if (filter) void act(() => pick(null))
    return
  }
  if (!sheet.hidden || (event.target as Element).matches('input, select')) return
  const key = event.key.toLowerCase()
  const chosen = RANGES[Number(key) - 1]
  if (chosen) void act(() => choose(chosen.id))
  else if (key === 'r') void act(ACTIONS.refresh as () => unknown)
  else if (key === 'h') void act(flipNames)
})

function keepInside(event: KeyboardEvent): void {
  const all = [...sheet.querySelectorAll<HTMLElement>('button, input, select, summary')].filter((one) => one.offsetParent !== null)
  const end = event.shiftKey ? all[0] : all.at(-1)
  if (document.activeElement !== end) return
  event.preventDefault()
  ;(event.shiftKey ? all.at(-1) : all[0])?.focus()
}

// ---- the pointer

let lit: string | null = null
/** One project stands out everywhere it is drawn. */
function hover(project: string | null): void {
  if (project === lit && project === null) return
  lit = project
  for (const part of view.querySelectorAll<HTMLElement>('[data-project]')) part.classList.toggle('faded', project !== null && part.dataset.project !== project)
}

function showTip(text: string, x: number, y: number): void {
  tip.textContent = text
  tip.hidden = false
  tip.style.left = `${Math.max(4, Math.min(x + 12, innerWidth - tip.offsetWidth - 4))}px`
  tip.style.top = `${y + 20 + tip.offsetHeight > innerHeight ? y - tip.offsetHeight - 10 : y + 18}px`
}

document.addEventListener('pointermove', ({ target, clientX, clientY }) => {
  const on = target instanceof Element ? target : null
  hover(on?.closest<HTMLElement>('[data-project]')?.dataset.project || null)
  const plot = on?.closest<HTMLElement>('.plot')
  for (const line of view.querySelectorAll<HTMLElement>('.pointer')) if (!plot?.contains(line)) line.hidden = true
  if (plot) return readChart(plot, clientX, clientY)
  const words = on?.closest<HTMLElement>('[data-tip]')?.dataset.tip
  if (words) showTip(words, clientX, clientY)
  else tip.hidden = true
})
document.addEventListener('pointerleave', () => { tip.hidden = true; hover(null) })
document.addEventListener('scroll', () => { tip.hidden = true }, true)

/** The chart at the pointer's hour: what was used by then, or what is ahead at this pace. */
function readChart(plot: HTMLElement, x: number, y: number): void {
  const one = answer?.limits.charts.find(({ id }) => id === plot.closest<HTMLElement>('.chart')?.dataset.chart)
  const line = plot.querySelector<HTMLElement>('.pointer')
  if (!one || !line) return
  const box = plot.getBoundingClientRect()
  const at = hourAt(one, (x - box.left) / box.width)
  line.style.left = `${(at - one.start) / (one.end - one.start) * 100}%`
  line.hidden = false
  showTip(chartWords(one, at), x, y)
}

function hourAt({ start, end }: Chart, part: number): number {
  return Math.min(end, Math.max(start, start + Math.round(part * (end - start) / HOUR_MS) * HOUR_MS))
}

function chartWords(one: Chart, at: number): string {
  const when = new Intl.DateTimeFormat(orca.locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at)
  const pace = `even pace ${Math.round(valueAt(one.even, at))}%`
  if (at <= one.now) return `${when}\n${Math.round(valueAt(usedPoints(one), at))}% used, ${pace}`
  const ahead = one.projection ? Math.round(valueAt(one.projection, at)) : 100
  return `${when}\n${ahead}% projected, ${pace}`
}

// ---- start

let soon: ReturnType<typeof setTimeout> | undefined
orca.plugin.on('changed', () => {
  soon ??= setTimeout(() => { soon = undefined; void ask() }, 150)
})
let columns = 0
addEventListener('resize', () => {
  const next = innerWidth >= 1200 ? 3 : innerWidth >= 900 ? 2 : 1
  if (next !== columns && answer) draw()
  columns = next
})
setInterval(() => void ask(), ASK_EVERY_MS)
const saved = await orca.storage.get('range').catch(() => null)
range = RANGES.find(({ id }) => id === saved)?.id ?? 'week'
await ask()
