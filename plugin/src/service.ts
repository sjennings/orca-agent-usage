// Keeps the readings current and answers the views. Everything it reaches outside this process is
// passed in, so the tests run it without model-runway, the collector or ssh.
import { join } from 'node:path'
import type { Doc } from './collect'
import { readJson, writeJson } from './files'
import { emptyHistory, readHistory, record, type History } from './limits/history'
import type { Report } from './limits/report'
import { agentOf, glance, limitsView, perHour, type Glance, type LimitsInput } from './limits/view'
import type { Preferences } from './preferences'
import type { Dashboard, RangeId, SettingsView } from './protocol'
import { messageOf } from './run'
import { burningNow, projectId, reduce, usageView, type Data, type Machine } from './usage'
import { AGENTS } from './vendor/agent-usage/usage-agents.js'

export type Place = { id: string; path: string }
export type Working = { count: number; terminals: Map<string, string[]> }
export type Sources = {
  report(options: { command: string; fresh: boolean }): Promise<Report>
  collectHere(preferences: Preferences): Promise<Doc>
  collectThere(host: string, preferences: Preferences): Promise<Doc>
  /** The person's local workspaces, and the agents at work in them. */
  places(): Promise<Place[]>
  working(): Promise<Working>
  changed(): void
  show(glance: Glance): void
  log(message: string): void
  now(): number
}

const MINUTE = 60_000
const LIMITS_EVERY = 5 * MINUTE
const USAGE_EVERY = 5 * MINUTE
/** While an agent works. */
const USAGE_EVERY_BUSY = 2 * MINUTE
/** A view asks at least once a minute while it is open. Sessions are read only while one does. */
const VIEWED = 2.5 * MINUTE

type Collected = { doc: Doc; at: number }

export class Service {
  private report: Report | null = null
  private limitsError: string | null = null
  private history: History = emptyHistory()
  private docs = new Map<string, Collected>()
  private machines = new Map<string, Machine>()
  private usageError: string | null = null
  private usageAt = 0
  private readingLimits: Promise<void> | null = null
  private limitsTried = 0
  private collecting: Promise<void> | null = null
  /** Rises when what is collected changes, so an answer to an earlier scan is dropped. */
  private scan = 0
  private viewedAt = 0
  private workers: Working = { count: 0, terminals: new Map() }
  private places: Place[] = []
  private memo: { data: Data; docs: Collected[]; rules: string } | null = null

  constructor(private sources: Sources, private folder: string, public preferences: Preferences) {}

  private file = (name: string) => join(this.folder, name)

  /** What the last run knew, so the first view is not empty. */
  async restore(): Promise<void> {
    this.history = readHistory(await readJson(this.file('readings.json')))
    const report = await readJson(this.file('report.json')) as Report | null
    if (Array.isArray(report?.limits) && Array.isArray(report?.silent)) this.report = report
    const saved = await readJson(this.file('usage.json')) as { docs?: [string, Collected][] } | null
    for (const [name, kept] of Array.isArray(saved?.docs) ? saved.docs : []) {
      if (Array.isArray(kept?.doc?.rows) && this.wanted().includes(name)) {
        this.docs.set(name, kept)
        if (name) this.machines.set(name, { name, state: 'read' })
      }
    }
    this.usageAt = this.docs.get('')?.at ?? 0
    this.updateGlance()
  }

  /** Called every so often: reads what is due. */
  async tick(): Promise<void> {
    const now = this.sources.now()
    const viewed = now - this.viewedAt < VIEWED
    if (viewed) await this.lookAround()
    const due: Promise<void>[] = []
    if (now - this.limitsTried >= LIMITS_EVERY) due.push(this.readLimits(false))
    if (viewed && this.usageDue(now)) due.push(this.collect())
    this.updateGlance()
    await Promise.all(due)
  }

  private usageDue(now: number): boolean {
    return !this.preferences.simple && now - this.usageAt >= (this.workers.count ? USAGE_EVERY_BUSY : USAGE_EVERY)
  }

  /** The person asked: reads everything now. */
  async refresh(): Promise<void> {
    await Promise.all([this.readLimits(true), this.preferences.simple ? null : this.collect()])
  }

  readLimits(fresh: boolean): Promise<void> {
    this.readingLimits ??= this.readLimitsNow(fresh).finally(() => {
      this.readingLimits = null
      this.sources.changed()
    })
    this.sources.changed()
    return this.readingLimits
  }

  private async readLimitsNow(fresh: boolean): Promise<void> {
    this.limitsTried = this.sources.now()
    try {
      this.report = await this.sources.report({ command: this.preferences.command, fresh })
      this.limitsError = null
      this.history = record(this.history, this.report.limits, this.sources.now())
      await this.save('readings.json', this.history)
      await this.save('report.json', this.report)
    } catch (error) {
      // The last reading stays up, with its age and this reason.
      this.limitsError = messageOf(error)
      this.sources.log(`Limits: ${this.limitsError}`)
    }
    this.updateGlance()
  }

  private wanted = () => ['', ...this.preferences.machines]

  collect(): Promise<void> {
    if (this.collecting) return this.collecting
    // A change of settings may have put another scan in this one's place by the time it ends.
    const own: Promise<void> = this.collectNow().finally(() => {
      if (this.collecting === own) this.collecting = null
      this.sources.changed()
    })
    this.collecting = own
    this.sources.changed()
    return own
  }

  private async collectNow(): Promise<void> {
    const scan = ++this.scan
    const { preferences } = this
    this.usageAt = this.sources.now()
    for (const name of preferences.machines) this.machines.set(name, { name, state: 'reading' })
    // Each machine shows as soon as it answers, and one that does not answer keeps its last figures.
    await Promise.all(this.wanted().map(async (name) => {
      try {
        const doc = await (name ? this.sources.collectThere(name, preferences) : this.sources.collectHere(preferences))
        if (scan !== this.scan) return
        this.docs.set(name, { doc, at: this.sources.now() })
        if (name) this.machines.set(name, { name, state: 'read' })
        else this.usageError = null
      } catch (error) {
        if (scan !== this.scan) return
        const problem = messageOf(error)
        this.sources.log(`Usage${name ? ` on ${name}` : ''}: ${problem}`)
        if (name) this.machines.set(name, { name, state: 'failed', problem })
        else this.usageError = problem
      }
      this.sources.changed()
    }))
    if (scan === this.scan) await this.save('usage.json', { docs: [...this.docs] })
  }

  private async save(name: string, value: unknown): Promise<void> {
    await writeJson(this.file(name), value).catch((error) => this.sources.log(`${name} was not saved: ${messageOf(error)}`))
  }

  /** An agent started, stopped or asked something. */
  async agentsChanged(): Promise<void> {
    if (this.sources.now() - this.viewedAt < VIEWED) await this.lookAround()
  }

  private async lookAround(): Promise<void> {
    const [places, working] = await Promise.all([
      this.sources.places().catch(() => this.places), this.sources.working().catch(() => this.workers)
    ])
    const news = JSON.stringify([...working.terminals]) !== JSON.stringify([...this.workers.terminals]) || working.count !== this.workers.count || places.length !== this.places.length
    this.places = places
    this.workers = working
    if (news) this.sources.changed()
  }

  private data(): Data | null {
    if (this.preferences.simple || !this.docs.size) return null
    const docs = [...this.docs.values()]
    const rules = JSON.stringify([this.preferences.modelRules, this.preferences.modelPrices])
    const { memo } = this
    if (memo?.rules === rules && memo.docs.length === docs.length && memo.docs.every((doc, i) => doc === docs[i])) return memo.data
    const data = reduce([...this.docs].map(([name, { doc }]) => ({ machine: name || null, doc })), this.sources.now(), this.preferences)
    this.memo = { data, docs, rules }
    return data
  }

  private limitsInput(data: Data | null): LimitsInput {
    return {
      report: this.report, error: this.limitsError, history: this.history, rows: data?.rows ?? [],
      preferences: this.preferences, now: this.sources.now()
    }
  }

  private updateGlance(): void {
    this.sources.show(glance(this.limitsInput(null)))
  }

  async read({ range, filter, charts }: { range: RangeId; filter: string | null; charts: boolean }): Promise<Dashboard> {
    const now = this.sources.now()
    const opened = now - this.viewedAt >= VIEWED
    this.viewedAt = now
    if (opened) await this.lookAround()
    if (this.usageDue(now)) void this.collect()
    if (now - this.limitsTried >= LIMITS_EVERY) void this.readLimits(false)
    const data = this.data()
    const input = this.limitsInput(data)
    const { claims, ...limits } = limitsView(input, charts && !this.preferences.simple)
    for (const chart of limits.charts) {
      const limit = this.report?.limits.find(({ id }) => id === chart.id)
      const agent = limit && agentOf(limit)
      if (data && agent) chart.burning = burningNow(data, agent, (recent) => perHour(limit, data.rows, recent), this.workers.terminals, now)
      chart.projects = chart.projects.map(projectId)
    }
    for (const ruler of limits.rulers) {
      ruler.segments = ruler.segments?.map(({ project, points }) => ({ project: project === null ? null : projectId(project), points })) ?? null
    }
    return {
      now, working: this.workers.count, simple: this.preferences.simple, hideNames: this.preferences.hideNames,
      busy: {
        limits: this.readingLimits !== null, usage: this.collecting !== null,
        machines: [...this.machines.values()].filter(({ state }) => state === 'reading').length
      },
      limits,
      usage: data && usageView({
        data, now, range, filter, claims, at: this.docs.get('')?.at ?? Math.max(...[...this.docs.values()].map(({ at }) => at)),
        machines: [...this.machines.values()], hideNames: this.preferences.hideNames, folders: new Set(this.places.map(({ path }) => path))
      }),
      usageError: this.preferences.simple ? null : this.usageError
    }
  }

  /** The workspace a project in the views is, if it is one here. */
  placeOf(project: string): Place | null {
    const found = Object.values(this.data()?.projects ?? {}).find(({ key }) => projectId(key) === project)
    return found?.machine === null ? this.places.find(({ path }) => path === found.path) ?? null : null
  }

  settings(): SettingsView {
    const subscriptions = new Map<string, SettingsView['subscriptions'][number]>()
    for (const limit of this.report?.limits ?? []) {
      const words = `${limit.label} ${Math.round(limit.pct)}%`
      const known = subscriptions.get(limit.subscription)
      if (known) known.detail += `, ${words}`
      else subscriptions.set(limit.subscription, { id: limit.subscription, name: limit.name, detail: words })
    }
    return {
      preferences: this.preferences,
      subscriptions: [...subscriptions.values()],
      silent: (this.report?.silent ?? []).map(({ name, reason }) => ({ name, reason })),
      agents: AGENTS.map(({ id, long, files }) => ({ id, name: long, files })),
      models: (this.data()?.models ?? []).map(({ agent, model, auto }) => ({ agent, model, auto })),
      machines: this.preferences.machines.map((name) => {
        const machine = this.machines.get(name)
        return { name, state: machine?.state === 'read' ? 'Read' : machine?.state === 'reading' ? 'Reading…' : machine?.problem ?? 'Not read yet' }
      }),
      problem: this.limitsError
    }
  }

  change(preferences: Preferences): void {
    const before = this.preferences
    this.preferences = preferences
    const collected = ({ simple, agentsOff, devcontainers, machines }: Preferences) => JSON.stringify([simple, agentsOff, devcontainers, machines])
    if (collected(before) !== collected(preferences)) {
      // A scan under the old choices may still answer: its figures are no longer wanted.
      this.scan++
      this.collecting = null
      this.usageAt = 0
      for (const name of [...this.docs.keys()]) if (!this.wanted().includes(name)) this.docs.delete(name)
      for (const name of [...this.machines.keys()]) if (!this.wanted().includes(name)) this.machines.delete(name)
    }
    if (before.command !== preferences.command) void this.readLimits(false)
    this.updateGlance()
    this.sources.changed()
  }
}
