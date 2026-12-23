import type { Burning, Chart, Dashboard, Limits, Ruler, Tick } from '../src/protocol'
import { html, n, type Markup } from './html'

/** What the view knows besides the answer it draws. */
export type Look = {
  /** The project's color, or none for the rest. */
  color(project: string | null): string
  name(project: string | null): string
  /** The limit whose chart the person picked. */
  picked: string | null
  allCharts: boolean
  columns: number
}

export function verdicts({ verdicts }: Limits, most = 3): Markup {
  return html`<section class="verdicts" aria-label="Forecasts">${verdicts.slice(0, most).map(({ level, old, one, two }) =>
    html`<div class="verdict level-${level} ${old && 'old'}"><h2>${one}</h2><p>${two}</p></div>`)}</section>`
}

export function rulers(limits: Limits, look: Look): Markup {
  const groups = new Map<string, Ruler[]>()
  for (const ruler of limits.rulers) groups.set(ruler.subscription, [...(groups.get(ruler.subscription) ?? []), ruler])
  return html`<section class="rulers" aria-label="Limits">
    ${notes(limits)}
    ${[...groups.values()].map((group) => html`<div class="pair ${group.length > 1 && 'many'}">${group.map((one) => ruler(one, look))}</div>`)}
    ${quiet(limits)}
  </section>`
}

function notes({ error, at, rulers, waiting, unopened, allHidden }: Limits): Markup {
  if (error) return html`<p class="problem" role="alert">${at ? 'The last reading failed, so these are older figures. ' : ''}${error}</p>`
  if (allHidden) return html`<p class="note">Limits hidden. <button class="link" data-do="settings" data-tab="limits">Manage subscriptions</button></p>`
  if (at === null) return html`<p class="note">Reading limits…</p>`
  if (!rulers.length && !waiting.length && !unopened.length) {
    return html`<p class="note">model-runway reports no limits. <button class="link" data-do="settings" data-tab="limits">Manage subscriptions</button></p>`
  }
  return html``
}

const quiet = ({ waiting, unopened }: Limits) => html`
  ${waiting.map((label) => html`<p class="quiet"><b>${label}</b> Awaiting reading</p>`)}
  ${unopened.length > 0 && html`<p class="quiet">Not started: ${unopened.join(', ')}</p>`}`

function ruler(one: Ruler, { color, name }: Look): Markup {
  const { id, label, level, pct, even, projected, old, main, kind } = one
  let left = 0
  const parts = (one.segments ?? [{ project: undefined, points: pct }]).map(({ project, points }) => {
    const from = left
    left += points
    if (project === undefined) return html`<i class="used" style="width:${n(pct)}%"></i>`
    const says = `${name(project)}: ${Math.round(points)} ${Math.round(points) === 1 ? 'point' : 'points'}`
    return html`<i class="used part" data-project="${project ?? ''}" data-tip="${says}" style="left:${n(from)}%;width:${n(points)}%;background:${color(project)}">${
      points >= 8 && html`<span>${name(project)}</span><b>${Math.round(points)}</b>`}</i>`
  })
  const says = level === 'out' ? `until ${one.resets}` : `resets ${one.resets}`
  const heading = one.dry ? `dry ${one.dry}` : level === 'out' ? '' : `ends at ${Math.round(projected)}%`
  return html`<div class="ruler level-${level} ${old && 'old'}" ${main && kind !== 'short' ? html`data-do="chart" data-id="${id}"` : ''}>
    <div class="ruler-head">
      <h3>${label}</h3>
      ${one.age && html`<span class="dim">${one.age}</span>`}
      <span class="gap"></span>
      ${one.surge && html`<span class="tone">${one.surge} now</span>`}
      <span class="muted wide">${one.pace}</span>
      <strong>${Math.round(pct)}%</strong>
      ${heading && html`<span class="${one.dry ? 'tone' : 'muted'}">${heading}</span>`}
      <span class="muted wide">${says}</span>
    </div>
    <div class="bar" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"
      aria-valuetext="${Math.round(pct)}% used, ${one.words}, ${says}">
      ${parts}
      ${level !== 'out' && projected > pct && html`<i class="hatch" style="left:${n(pct)}%;width:${n(projected - pct)}%"></i>`}
      <i class="even" style="left:${n(even)}%" data-tip="An even pace would be at ${Math.round(even)}%"></i>
    </div>
    ${ticks(one.ticks, 4)}
  </div>`
}

/** A label is left out where less than `least` percent of the width is its own. */
const ticks = (all: Tick[], least: number) => html`<div class="ticks" aria-hidden="true">${all.map(({ x, end, label, now }) =>
  html`<i style="left:${n(x)}%;width:${n(end - x)}%" class="${now && 'now'}">${end - x >= least && label}</i>`)}</div>`

const RANK = { ok: 0, tight: 1, over: 2, out: 3 }

/** The narrow panel's limits: the most urgent of each subscription, or all of them. */
export function glance(limits: Limits, all: boolean): Markup {
  const urgent = new Map<string, Ruler>()
  for (const ruler of limits.rulers) {
    const known = urgent.get(ruler.subscription)
    // The first is the subscription's main limit: another takes its place only when it is in more danger.
    if (!known || RANK[ruler.level] > RANK[known.level]) urgent.set(ruler.subscription, ruler)
  }
  const shown = all ? limits.rulers : [...urgent.values()]
  const more = limits.rulers.length - urgent.size
  return html`<section class="glance" aria-label="Limits">${notes(limits)}
    ${shown.map(({ label, pct, even, projected, words, level, old, resets, surge, main, age }) => html`
      <div class="level-${level} ${old && 'old'} ${!main && 'minor'}" data-tip="Resets ${resets}${age ? `, ${age}` : ''}">
        <div class="ruler-head"><h3>${label}</h3><span class="gap"></span><strong>${Math.round(pct)}%</strong></div>
        <div class="bar thin" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}">
          <i class="used" style="width:${n(pct)}%"></i>
          ${level !== 'out' && projected > pct && html`<i class="hatch" style="left:${n(pct)}%;width:${n(projected - pct)}%"></i>`}
          <i class="even" style="left:${n(even)}%"></i>
        </div>
        <p class="${level === 'ok' ? 'muted' : 'tone'}">${words}${surge && `, ${surge} now`}</p>
      </div>`)}
    ${more > 0 && html`<p class="under"><button class="link" data-do="all-limits">${all ? 'Show fewer limits' : `Show ${more} more ${more === 1 ? 'limit' : 'limits'}`}</button></p>`}
    ${quiet(limits)}</section>`
}

export function charts({ limits }: Dashboard, look: Look): Markup {
  const all = [...limits.charts]
  const at = all.findIndex(({ id }) => id === look.picked)
  if (at > 0) all.unshift(...all.splice(at, 1))
  const shown = look.allCharts ? all : all.slice(0, look.columns)
  const more = all.length - shown.length
  if (!all.length) return html``
  return html`<section class="charts" aria-label="Forecast charts">${shown.map((one) => chart(one, look))}</section>
    ${(more > 0 || look.allCharts && all.length > look.columns) && html`<p class="under"><button class="link" data-do="all-charts">${
      look.allCharts ? 'Show fewer charts' : `Show ${more} more ${more === 1 ? 'chart' : 'charts'}`}</button></p>`}`
}

/** Between two known points, the straight line. */
export function valueAt(points: [number, number][], at: number): number {
  for (let i = 1; i < points.length; i++) {
    const [[t0, v0], [t1, v1]] = [points[i - 1], points[i]]
    if (at <= t1) return t1 > t0 ? v0 + (v1 - v0) * (Math.max(at, t0) - t0) / (t1 - t0) : v1
  }
  return points.at(-1)?.[1] ?? 0
}

export const usedPoints = ({ times, tops }: Chart) => times.map((t, i): [number, number] => [t, tops[tops.length - 1][i]])

function chart(one: Chart, look: Look): Markup {
  const { color } = look
  const { start, end, now, times, tops, projects, even, projection, surge, dryAt, level } = one
  const x = (t: number) => (t - start) / (end - start) * 100
  const y = (v: number) => 100 - Math.max(0, Math.min(100, v))
  const line = (points: [number, number][]) => points.map(([t, v], i) => `${i ? 'L' : 'M'}${n(x(t))} ${n(y(v))}`).join('')
  const edge = (band: number) => times.map((t, i): [number, number] => [t, tops[band][i]])
  const bands = tops.map((_top, band) => {
    const under = band ? edge(band - 1).reverse() : [[times[times.length - 1], 0], [times[0], 0]] as [number, number][]
    const project = band < projects.length ? projects[band] : null
    return html`<path class="band" data-project="${project ?? ''}" style="fill:${color(project)}" d="${line(edge(band))}${line(under).replace('M', 'L')}Z" />`
  })
  // Flat stretches of the even pace are the hours the forecast leaves out.
  const breaks = even.slice(1).flatMap(([t, v], i) => (v === even[i][1] && t > even[i][0]
    ? [html`<rect class="break" x="${n(x(even[i][0]))}" y="0" width="${n(x(t) - x(even[i][0]))}" height="100" />`] : []))
  const used = usedPoints(one).at(-1)![1]
  const last = projection?.at(-1)
  const middle = start + (end - start) * 0.62
  // The label keeps to the side of the even pace that the projection leaves free.
  const over = Boolean(dryAt) || (last?.[1] ?? 100) >= 100
  return html`<article class="chart level-${level}" data-chart="${one.id}">
    <header><h3>${one.label}</h3><span class="gap"></span>${one.since && html`<span class="dim small">${one.since}</span>`}${one.perPoint && html`<span class="muted">1% ≈ <b>${one.perPoint}</b></span>`}</header>
    <div class="frame">
      <span class="axis" style="top:0">100%</span><span class="axis" style="top:50%">50%</span>
      <div class="plot">
        ${dryAt && html`<i class="dry" style="left:${n(x(dryAt))}%"></i>`}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${one.label}: ${Math.round(one.pct)}% used">
          ${breaks}
          <path class="grid" d="M0 25H100M0 50H100M0 75H100" />
          ${bands}
          <path class="even-line" d="${line(even)}" />
          ${projection && html`<path class="projection" d="${line(projection)}" />`}
          ${surge && html`<path class="surge" d="${line(surge)}" />`}
          <path class="used-line" d="${line(usedPoints(one))}" />
        </svg>
        <i class="now-line" style="left:${n(x(now))}%"></i><i class="dot" style="left:${n(x(now))}%;top:${n(y(used))}%"></i>
        <span class="tag muted" style="${over ? 'left' : 'right'}:${over ? 62 : 38}%;top:calc(${n(y(valueAt(even, middle)))}% ${over ? '+ 8px' : '- 22px'})">even pace</span>
        ${dryAt ? html`<span class="tag tone" style="right:4px;bottom:4px">dry for ${one.dryFor}</span>`
          : last && html`<span class="tag tone" style="right:0;top:calc(${n(y(last[1]))}% ${last[1] > 88 ? '+ 4px' : '- 20px'})">heading for ${Math.round(last[1])}%</span>`}
        <i class="pointer" hidden></i>
      </div>
      ${ticks(one.days, one.month ? 10 : 8)}
    </div>
    ${one.burning && burningNow(one.burning, one.provider, look)}
  </article>`
}

function burningNow({ rows, more }: Burning, provider: string, { color, name }: Look): Markup {
  return html`<div class="burning">
    <header><h4>Burning now</h4><span class="dim">last hour${provider === 'agy' && ', all Antigravity models'}</span></header>
    ${rows.length === 0 && html`<p class="dim">Nothing in the last hour.</p>`}
    ${rows.map(({ project, tokens, perHour, quiet, working, terminal }) => {
      const row = html`<i class="swatch" style="background:${color(project)}"></i><span class="name">${name(project)}</span>
        ${working > 0 && html`<span class="dim"><i class="pulse"></i>${working} ${working === 1 ? 'agent' : 'agents'}</span>`}
        <span class="gap"></span><b>${tokens}</b><span class="rate muted">${perHour}</span>`
      const as = `row ${quiet ? 'muted' : ''}`
      return terminal
        ? html`<button class="${as}" data-do="agent" data-id="${terminal}" data-tip="Show the agent working here">${row}</button>`
        : html`<div class="${as}">${row}</div>`
    })}
    ${more && html`<p class="dim">${more}</p>`}
  </div>`
}

/** The refresh button's neighbour: what is going on, or how old the figures are. */
export function stateWords({ busy, usage, limits, now, simple }: Dashboard): string {
  if (busy.machines) return `${usage ? 'Partial, waiting' : 'Waiting'} for ${busy.machines} ${busy.machines === 1 ? 'machine' : 'machines'}…`
  if (busy.usage && !usage) return 'Reading sessions…'
  if (busy.usage || busy.limits) return 'Updating…'
  const at = simple || !usage ? limits.at : Math.min(usage.at, limits.at ?? usage.at)
  if (at === null) return ''
  const minutes = Math.floor((now - at) / 60_000)
  return minutes < 1 ? 'Updated just now' : minutes < 60 ? `Updated ${minutes} min ago` : `Updated ${Math.floor(minutes / 60)} h ago`
}
