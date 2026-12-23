// The only source of quota percentages. model-runway finds the accounts' credentials itself; this
// plugin never sees them.
import { complaint, NotFound, run } from '../run'
import { parseReport, type Report } from './report'

const TIMEOUT_MS = 90_000
/** Younger than this, model-runway answers from its cache and contacts no provider. */
const MAX_AGE = '4m'

export async function readReport({ command = '', fresh = false }: { command?: string; fresh?: boolean } = {}): Promise<Report> {
  const program = command || 'model-runway'
  const args = ['--json', '--full', '--no-credential-refresh', '--max-age', fresh ? '30s' : MAX_AGE]
  const result = await run(program, args, { timeout: TIMEOUT_MS }).catch((error: unknown) => {
    if (error instanceof NotFound) {
      throw new Error(command
        ? `${command} was not found. Check the model-runway path in Settings.`
        : 'model-runway was not found. Install it, or give its path in Settings.')
    }
    throw error
  })
  // It can report some providers and still exit with an error for the others.
  let answer: unknown
  try {
    answer = JSON.parse(result.stdout)
  } catch {
    throw new Error(result.code === 0 ? 'model-runway did not answer with JSON.' : complaint(result, 'model-runway'))
  }
  return parseReport(answer)
}
