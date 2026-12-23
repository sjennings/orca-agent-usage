import type { Price, Week } from '../src/preferences'
import type { SettingsView } from '../src/protocol'
import { html, icon, type Markup } from './html'

export type Tab = 'limits' | 'collection' | 'models' | 'forecast'
const TABS: { id: Tab; label: string }[] = [
  { id: 'limits', label: 'Subscriptions' }, { id: 'collection', label: 'Collection' }, { id: 'models', label: 'Models' }, { id: 'forecast', label: 'Forecast' }
]
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

export function settingsPage(view: SettingsView, tab: Tab): Markup {
  const page = { limits, collection, models, forecast }[tab]
  return html`<div class="sheet" role="dialog" aria-modal="true" aria-label="Agent Usage settings">
    <header><h1>Settings</h1>
      <div class="tabs" role="group" aria-label="Settings">${TABS.map(({ id, label }) =>
        html`<button data-do="tab" data-id="${id}" data-focus="tab-${id}" aria-pressed="${id === tab ? 'true' : 'false'}">${label}</button>`)}</div>
      <span class="gap"></span><button class="icon-button" data-do="close-settings" data-focus="close-settings" aria-label="Close settings">${icon('close')}</button></header>
    <p class="problem" id="wrong" role="alert" hidden></p>
    <div class="page" data-scroll="settings">${page(view)}</div></div>`
}

const row = (title: string, detail: string | Markup, control: Markup | string = '') =>
  html`<div class="setting"><div><b>${title}</b><p class="muted">${detail}</p></div>${control}</div>`

const toggle = (set: string, on: boolean, label: string, id = '') =>
  html`<input type="checkbox" class="switch" role="switch" data-set="${set}" data-id="${id}" data-focus="${set}-${id}" aria-label="${label}" ${on ? html`checked` : ''}>`

function limits({ preferences, subscriptions, silent, problem }: SettingsView): Markup {
  return html`
    <h2>Shown limits</h2><p class="muted">Every subscription model-runway reports. A hidden one keeps its history.</p>
    ${problem && html`<p class="problem">${problem}</p>`}
    ${subscriptions.map(({ id, name, detail }) => row(name, detail, toggle('hidden', !preferences.hidden.includes(id), `Show ${name}`, id)))}
    ${silent.length > 0 && html`<h2>Without a limit to draw</h2>${silent.map(({ name, reason }) => row(name, reason))}`}
    <h2>model-runway</h2>
    ${row('Path', 'Leave empty to look for it on your PATH and where mise, Homebrew and npm put programs.', html`<form data-form="command">
      <input name="command" value="${preferences.command}" placeholder="model-runway" aria-label="Path of model-runway" spellcheck="false"><button>Save</button></form>`)}
    <p class="muted">Accounts and credentials are set up in model-runway. This plugin only reads the percentages it reports.</p>`
}

function collection({ preferences, agents, machines }: SettingsView): Markup {
  return html`
    <h2>Dashboard</h2>
    ${row('Simple mode', 'Limits and forecasts only. No session file is read, here or on other machines.', toggle('simple', preferences.simple, 'Simple mode'))}
    ${row('Hide names', 'Made-up names for projects, sessions and machines, for a screenshot. H does the same.', toggle('hideNames', preferences.hideNames, 'Hide names'))}
    <h2>Agents</h2><p class="muted">Which agents’ session files to read. Turning one off keeps what is already on record.</p>
    ${agents.map(({ id, name, files }) => row(name, files, toggle('agentsOff', !preferences.agentsOff.includes(id), `Read ${name}`, id)))}
    <h2>Dev containers</h2>
    ${row('Read dev containers', 'Uses Docker to find Claude Code and Codex sessions inside containers.', toggle('devcontainers', preferences.devcontainers, 'Read dev containers'))}
    <h2>Other machines</h2><p class="muted">Hosts from your SSH config that let you in without a password. They need Node 18 or later. The collector is copied to ~/.cache/herdr-agent-usage there.</p>
    ${machines.map(({ name, state }) => row(name, state, html`<button data-do="remove-machine" data-id="${name}">Remove</button>`))}
    <form data-form="machine"><input name="machine" placeholder="host or user@host" aria-label="SSH host" spellcheck="false"><button>Add</button></form>`
}

const price = (label: string, name: string, value: number | undefined) =>
  html`<label>${label}<input name="${name}" value="${value ?? ''}" inputmode="decimal" size="6"></label>`

function modelRow(name: string, detail: string, rule: 'other' | 'agent' | undefined, own: Price | undefined, mine: string): Markup {
  return html`<details class="setting model" data-key="${name}"><summary><b>${name}</b><span class="muted">${detail}</span></summary>
    <form data-form="model" data-id="${name}">
      <label>Counts as<select name="rule">${[['', 'Auto'], ['other', 'Other model'], ['agent', mine]].map(([value, label]) =>
        html`<option value="${value}" ${value === (rule ?? '') ? html`selected` : ''}>${label}</option>`)}</select></label>
      ${price('Input', 'in', own?.in)}${price('Cached input', 'cached', own?.cached)}${price('Output', 'out', own?.out)}
      <button>Save</button><p class="muted">USD per million tokens. Leave all three empty for no price.</p></form></details>`
}

const same = (a: string) => ([b]: [string, unknown]) => a.toLowerCase() === b.toLowerCase()
const priced = (own: Price | undefined) => (own ? `, $${own.in} in, $${own.out} out` : '')

function models({ preferences: { modelRules, modelPrices }, models }: SettingsView): Markup {
  const listed = new Set(models.map(({ model }) => model.toLowerCase()))
  const patterns = [...new Set([...Object.keys(modelRules), ...Object.keys(modelPrices)])].filter((key) => !listed.has(key.toLowerCase()))
  return html`
    <h2>Models</h2><p class="muted">Auto goes by the session files. Choose Other for another vendor’s model run through Claude Code or Codex: it stays out of the agent’s limit and costs what you enter here.</p>
    ${models.length === 0 && html`<p class="note">The next refresh lists your models here.</p>`}
    ${models.map(({ agent, model, auto }) => {
      const mine = agent === 'codex' ? 'Codex' : 'Claude'
      const rule = Object.entries(modelRules).find(same(model))?.[1]
      const own = Object.entries(modelPrices).find(same(model))?.[1]
      const other = rule ? rule === 'other' : auto
      return modelRow(model, `${other ? 'Other' : mine}${rule ? '' : ', auto'}${priced(own)}`, rule, own, mine)
    })}
    <h2>Patterns</h2><p class="muted">For models by name, with * for any characters, such as qwen*. A model’s own choice comes first, then the longest pattern.</p>
    ${patterns.map((key) => modelRow(key, `${modelRules[key] === 'agent' ? 'Claude or Codex' : modelRules[key] === 'other' ? 'Other' : 'Auto'}${priced(modelPrices[key])}`,
      modelRules[key], modelPrices[key], 'Claude or Codex'))}
    <form data-form="pattern"><input name="pattern" placeholder="qwen*" aria-label="Pattern" spellcheck="false"><button>Add as Other</button></form>`
}

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const DEFAULT_DAY: Week[number] = [[480, 1440]]

function forecast({ preferences: { schedule } }: SettingsView): Markup {
  return html`<h2>Active hours</h2>
    <p class="muted">Weekly and monthly forecasts count these hours only. Write periods as 09:00-12:30, 13:30-18:00, and leave a day off empty. Shorter limits and recent surges run on the clock.</p>
    <form data-form="schedule" class="schedule">${DAYS.map((day, i) => html`<label><span>${day}</span>
      <input name="day-${i}" value="${(schedule?.[i] ?? DEFAULT_DAY).map(([a, b]) => `${clock(a)}-${clock(b)}`).join(', ')}" spellcheck="false"></label>`)}
      <div><button>Save</button><button type="button" data-do="copy-monday">Copy Monday to weekdays</button><button type="button" data-do="reset-schedule">Restore 08:00-24:00</button></div></form>`
}

/** The periods someone typed for one day. Throws what is wrong with them. */
export function periods(text: string, day: string): Week[number] {
  if (!text.trim()) return []
  const all = text.split(',').map((part): [number, number] => {
    const match = /^\s*(\d{1,2}):([0-5]\d)\s*[-–]\s*(\d{1,2}):([0-5]\d)\s*$/.exec(part)
    const [from, to] = match ? [Number(match[1]) * 60 + Number(match[2]), Number(match[3]) * 60 + Number(match[4])] : [0, 0]
    if (!match || from >= to || to > 1440) throw new Error(`${day}: write periods like 09:00-17:30, ending later the same day, by 24:00.`)
    return [from, to]
  }).sort((a, b) => a[0] - b[0])
  if (all.some(([from], i) => i > 0 && from < all[i - 1][1])) throw new Error(`${day}: periods cannot overlap.`)
  return all
}

/** The price someone typed, or null for none. Throws what is wrong with it. */
export function priceOf(fields: Record<'in' | 'cached' | 'out', string>): Price | null {
  const read = (text: string) => (text.trim() === '' ? null : Number(text.trim().replace(/^\$/, '').replace(',', '.')))
  const [input, cached, output] = [read(fields.in), read(fields.cached), read(fields.out)]
  if (input === null && output === null && cached === null) return null
  const valid = (value: number | null): value is number => value !== null && Number.isFinite(value) && value >= 0
  if (!valid(input) || !valid(output)) throw new Error('Enter the input and the output price, in USD per million tokens.')
  if (cached !== null && !valid(cached)) throw new Error('Leave the cached price empty, or enter it in USD per million tokens.')
  return { in: input, out: output, ...(cached === null ? {} : { cached }) }
}
