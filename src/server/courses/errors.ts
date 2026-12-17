/**
 * Expected, user-facing failures from the courses area. Server functions
 * turn these into `{ ok: false, error, field }` results (see toResult) so
 * the page can show the message next to the right control.
 */
type CoursesErrorCode = 'not_found' | 'invalid' | 'blocked' | 'not_configured'

export class CoursesError extends Error {
  constructor(
    public readonly code: CoursesErrorCode,
    message: string,
    public readonly field?: string,
  ) {
    super(message)
    this.name = 'CoursesError'
  }
}

type Failure = { ok: false; code: CoursesErrorCode; error: string; field?: string }
export type Result<T extends object = object> = ({ ok: true } & T) | Failure

export async function toResult<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, ...(await fn()) }
  } catch (error) {
    if (error instanceof CoursesError) {
      return {
        ok: false,
        code: error.code,
        error: error.message,
        ...(error.field ? { field: error.field } : {}),
      }
    }
    throw error
  }
}

export const notFound = (what = 'Course') => new CoursesError('not_found', `${what} not found.`)
