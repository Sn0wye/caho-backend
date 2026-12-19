// SQLSTATE Postgres raises when a write breaks a UNIQUE constraint.
// https://www.postgresql.org/docs/current/errcodes-appendix.html
const UNIQUE_VIOLATION = '23505';

/**
 * Whether a database error came from a UNIQUE constraint, so a write that lost
 * a race to the same value can answer 4xx instead of 500.
 *
 * @example
 * try { await db.insert(users).values(row); }
 * catch (error) { if (isUniqueViolation(error)) return null; throw error; }
 */
export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  return (error as { code?: unknown }).code === UNIQUE_VIOLATION;
}
