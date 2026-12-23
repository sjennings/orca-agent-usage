import type { Dashboard, Figures, RangeId, Row, Usage } from '../src/protocol'
import { html, icon, n, type Markup } from './html'
import type { Look } from './limits'

export const RANGES: { id: RangeId; label: string }[] = [
  { id: 'day', label: '24 hours' }, { id: 'week', label: '7 days' }, { id: 'month', label: '30 days' }, { id: 'all', label: 'All' }
]
const PROJECTS_FIRST = 10
const YEAR_ROWS = 7

export type Folds = { shut: Set<string>; allProjects: boolean }

export function usageSection(dashboard: Dashboard, range: RangeId, look: Look, folds: Folds): Markup {
  const { usage, usageError, simple } = dashboard
  if (simple) return html``
  const failed = usageError && html`<p class="problem" role="alert">Sessions could not be read. ${usageError} <button class="link" data-do="refresh">Try again</button></p>`
  if (!usage) return html`<section class="usage">${failed || html`<p class="note">Reading sessions…</p>`}</section>`
  return html`<section class="usage" aria-label="Usage">${failed}
    ${toolbar(usage, range, look)}
    <div class="columns">
      ${projects(usage, look, folds)}
      <div class="column">${bars(usage, look)}${sessions(usage)}</div>
      <div class="column">${models(usage, folds)}${machines(usage, folds)}</div>
    </div>
  </section>
  ${year(usage)}`
}

const said = ({ tokens, cost, parts: [input, output, write, read] }: Figures) =>
  `${tokens} tokens${cost && `, ${cost}`}\n${input} input, ${output} output\n${write} cache write, ${read} cache read`

function toolbar(usage: Usage, range: RangeId, { color, name }: Look): Markup {
  const { figures: { tokens, cost, parts }, filter, change, empty } = usage
  const words = ['input', 'output', 'cache write', 'cache read']
  return html`<header class="toolbar">
    <div class="tabs" role="group" aria-label="Range">${RANGES.map(({ id, label }, i) =>
      html`<button data-do="range" data-id="${id}" data-focus="range-${id}" aria-pressed="${id === range ? 'true' : 'false'}">${label} <kbd>${i + 1}</kbd></button>`)}</div>
    ${filter && html`<button class="filter" data-do="filter" data-id="" data-focus="unfilter" aria-label="Show every project">
      <i class="swatch" style="background:${color(filter)}"></i>${name(filter)}${icon('close', 12)}</button>`}
    ${empty ? html`<span class="muted">${empty}</span>` : html`
      <span class="total"><strong>${tokens}</strong> tokens${change && html`<span class="muted">, ${change}</span>`}</span>
      <span class="split">${parts.map((part, i) => html`<span><b>${part}</b> ${words[i]}</span>`)}</span>`}
    <span class="gap"></span>
    ${cost && !empty && html`<span class="muted"><b>${cost}</b> at API prices</span>`}
  </header>`
}

function projects({ projects, names, filter }: Usage, { color }: Look, { allProjects }: Folds): Markup {
  const shown = allProjects ? projects : projects.slice(0, PROJECTS_FIRST)
  // What tells two projects of one name apart matters only where both are listed.
  const times = new Map<string, number>()
  for (const { key } of shown) times.set(names[key]?.name, (times.get(names[key]?.name) ?? 0) + 1)
  return html`<div class="column"><h2>Projects</h2><div class="list" data-scroll="projects">
    ${shown.map(({ key, tokens, cost, share, line, figures }) => {
      const { name, mark, open } = names[key] ?? { name: 'Unknown project', mark: '', open: false }
      return html`<div class="row project" data-project="${key}" data-tip="${said(figures)}">
        <button class="pick" data-do="filter" data-id="${key}" data-focus="project-${key}" aria-pressed="${key === filter ? 'true' : 'false'}">
          <i class="swatch" style="background:${color(key)}"></i><span class="name">${name}</span>
          ${mark && (times.get(name) ?? 0) > 1 && html`<span class="dim name">${mark}</span>`}
        </button>
        ${open && html`<button class="go" data-do="project" data-id="${key}" aria-label="Open the workspace ${name}" data-tip="Open its workspace">${icon('expand', 11)}</button>`}
        ${line ? html`<svg class="line" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"><path style="stroke:${color(key)}" d="${line.map((v, i) =>
          `${i ? 'L' : 'M'}${n(i / (line.length - 1) * 100)} ${n(19 - v * 18)}`).join('')}" /></svg>` : html`<span class="line"></span>`}
        ${figureCells({ tokens, cost, share })}</div>`
    })}
    ${projects.length > PROJECTS_FIRST && html`<button class="link" data-do="all-projects">${allProjects ? 'Show fewer' : `${projects.length - PROJECTS_FIRST} more`}</button>`}
  </div></div>`
}

const figureCells = ({ tokens, cost, share }: Pick<Row, 'tokens' | 'cost' | 'share'>) =>
  html`<b class="figure">${tokens}</b><span class="figure dim cost">${cost}</span><span class="figure muted share">${share}</span>`

function bars({ bars, scale, colors, empty, before }: Usage, { color }: Look): Markup {
  if (empty) return html`<p class="note">${empty}</p>`
  return html`<div class="bars" role="img" aria-label="Tokens over the range">
      ${scale.map(({ at, label }) => html`<span class="line-at" style="bottom:${n(at * 100)}%"><i>${label}</i></span>`)}
      <div class="stacks">${bars.map(({ title, parts, figures }, i) => html`<div class="stack ${i === bars.length - 1 && 'open'}" data-tip="${title}\n${said(figures)}">${
        parts.map((part, at) => part > 0.004 && html`<i data-project="${colors[at] ?? ''}" style="height:${n(part * 100)}%;background:${color(colors[at] ?? null)}"></i>`).reverse()}</div>`)}</div>
    </div>
    <div class="bar-ticks" aria-hidden="true">${bars.map(({ tick }) => html`<span>${tick && html`<i>${tick}</i>`}</span>`)}</div>
    ${before && html`<p class="dim">${before}</p>`}`
}

const sessions = ({ sessions, sessionsTitle }: Usage) => html`<h2 class="next">${sessionsTitle}</h2>
  ${sessions.length === 0 && html`<p class="dim">None in this range</p>`}
  ${sessions.map(({ title, project, detail, tokens, cost }) => html`<div class="session" data-project="${project}">
    <span class="name">${title}</span><b class="figure">${tokens}</b><span class="figure dim cost">${cost}</span><span class="muted detail">${detail}</span></div>`)}`

const track = (bar: number) => html`<span class="track"><i style="width:${n(Math.min(1, bar) * 100)}%"></i></span>`

function fold(id: string, name: string, { shut }: Folds, rest: Markup | false | '' = false): Markup {
  const open = !shut.has(id)
  return html`<button class="fold" data-do="fold" data-id="${id}" data-focus="fold-${id}" aria-expanded="${open ? 'true' : 'false'}">${icon(open ? 'shut' : 'open', 11)}<span class="name">${name}</span>${rest}</button>`
}

const models = ({ models }: Usage, folds: Folds) => html`<h2>Models</h2><div class="list" data-scroll="models">${models.map(({ agent, name, tokens, cost, rows, more }) => html`
  <div class="row group">${fold(`models:${agent}`, name, folds)}<b class="figure">${tokens}</b><span class="figure dim cost">${cost}</span></div>
  ${!folds.shut.has(`models:${agent}`) && html`${rows.map(({ name, note, model, bar, share, tokens, cost }) =>
    html`<div class="row child" data-tip="${name}\n${tokens} tokens${cost && `, ${cost}`}"><span class="name">${name}</span>
      ${note && (model ? html`<button class="link small" data-do="settings" data-tab="models">${note}</button>` : html`<span class="dim small">${note}</span>`)}
      <span class="gap"></span>${track(bar)}<span class="figure muted share">${share}</span></div>`)}
    ${more && html`<p class="child dim">${more}</p>`}`}`)}</div>`

const machines = ({ machines, quietMachines, warnings, subagents }: Usage, folds: Folds) => html`<h2 class="next">Machines</h2>
  ${machines.map(({ id, name, boxes, bar, share, tokens }) => html`
    <div class="row">${boxes.length ? fold(`machine:${id}`, name, folds) : html`<span class="name strong">${name}</span>`}<span class="gap"></span>${track(bar)}<b class="figure">${tokens}</b><span class="figure muted share">${share}</span></div>
    ${!folds.shut.has(`machine:${id}`) && boxes.map((box) =>
      html`<div class="row child"><span class="name">${box.name}</span>${box.note && html`<span class="dim small">${box.note}</span>`}<span class="gap"></span>${track(box.bar)}<b class="figure">${box.tokens}</b><span class="figure muted share">${box.share}</span></div>`)}`)}
  ${quietMachines.map(({ name, state }) => html`<div class="row"><span class="name strong">${name}</span><span class="gap"></span><span class="dim">${state}</span></div>`)}
  ${warnings.map((warning) => html`<p class="dim cut" data-tip="${warning}">${warning}</p>`)}
  ${warnings.length > 0 && html`<p class="small muted">No dev containers? <button class="link" data-do="settings" data-tab="collection">Turn them off in Settings</button></p>`}
  ${subagents && html`<p class="muted">Subagents: <b>${subagents}</b> of the tokens</p>`}`

function year({ year: { steps, words, months, split, caption, records } }: Usage): Markup {
  const weeks = steps.length / YEAR_ROWS
  return html`<section class="year" aria-label="The year">
    <div class="calendar" data-scroll="year" style="--weeks:${weeks}">
      <div class="months" aria-hidden="true">${months.map(([week, name]) => html`<span style="grid-column:${week + 1}">${name}</span>`)}</div>
      <div class="days" role="img" aria-label="Tokens a day over the last ${weeks} weeks">${steps.map((step, i) =>
        html`<i class="step-${step < 0 ? 'none' : step} ${split !== null && Math.floor(i / YEAR_ROWS) === split && 'split'}" ${words[i] ? html`data-tip="${words[i]}"` : ''}></i>`)}</div>
      <p class="small dim key"><span>${caption}</span><span class="gap"></span>less ${[1, 2, 3, 4, 5].map((step) => html`<i class="step-${step}"></i>`)} more</p>
    </div>
    <div class="records"><h2>The year</h2><dl>${records.map(([name, value]) => html`<dt>${name}</dt><dd>${value}</dd>`)}</dl></div>
  </section>`
}

/** The windows before this one, one row a limit. */
export function earlier({ limits }: Dashboard): Markup {
  const rows = limits.charts.filter((chart) => chart.earlier.length > 0)
  if (!rows.length) return html``
  return html`<section class="earlier" aria-label="Earlier windows"><h2>Earlier windows</h2>${rows.map(({ label, earlier }) => html`
    <div class="weeks"><span class="muted name">${label}</span><div>${earlier.map(({ span, peak, words, level, cut }) => html`
      <i class="week level-${level} ${cut && 'cut'}" data-tip="${span}: ${words}${cut && ', reset early'}"><b style="height:${n(Math.max(4, Math.min(100, peak)))}%"></b></i>`)}</div>
      <span class="figure muted">${earlier.at(-1)!.peak}%</span></div>`)}</section>`
}
