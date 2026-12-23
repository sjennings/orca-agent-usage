// Markup as text. Everything put into a template is escaped, unless it is markup made the same way.
export class Markup {
  constructor(readonly text: string) {}
  toString() { return this.text }
}
type Part = Markup | string | number | boolean | null | undefined | Part[]

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function show(part: Part): string {
  if (part instanceof Markup) return part.text
  if (Array.isArray(part)) return part.map(show).join('')
  if (part === null || part === undefined || typeof part === 'boolean') return ''
  return String(part).replace(/[&<>"']/g, (c) => ESCAPES[c])
}

export function html(strings: TemplateStringsArray, ...parts: Part[]): Markup {
  return new Markup(strings.reduce((all, string, i) => all + show(parts[i - 1]) + string))
}

/** A figure for CSS or SVG, short enough to read. */
export const n = (value: number) => String(Math.round(value * 100) / 100)

const ICONS = {
  refresh: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5',
  settings: 'M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4M16 4v4M8 10v4M14 16v4',
  expand: 'M15 3h6v6M21 3l-7 7M9 21H3v-6M3 21l7-7',
  close: 'M18 6 6 18M6 6l12 12',
  open: 'm9 18 6-6-6-6',
  shut: 'm6 9 6 6 6-6'
}
export const icon = (name: keyof typeof ICONS, size = 14) =>
  html`<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}" /></svg>`
