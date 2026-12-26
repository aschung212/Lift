/** Whether two column values are the same to Postgres. Timestamps come back in another format than they were sent. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b || (a == null && b == null)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameValue(item, b[i]))
  }
  if (typeof a === 'number' && typeof b === 'number') return Math.fround(a) === Math.fround(b)
  if (typeof a === 'string' && typeof b === 'string' && /^\d{4}-\d\d-\d\dT/.test(a)) {
    return Date.parse(a) === Date.parse(b)
  }
  return false
}

/** Whether writing `sent` over `server` would change nothing. Columns `sent` leaves out don't count. */
export function sameRow(sent: object, server: object | undefined): boolean {
  if (!server) return false
  const stored = server as Record<string, unknown>
  return Object.entries(sent).every(([column, value]) => sameValue(value, stored[column]))
}
