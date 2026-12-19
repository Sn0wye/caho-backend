import { describe, expect, it } from 'bun:test';
import { isUniqueViolation } from './unique-violation';

describe('isUniqueViolation', () => {
  it('accepts a Postgres error with SQLSTATE 23505', () => {
    expect(isUniqueViolation(Object.assign(new Error('dup'), { code: '23505' }))).toBe(true);
  });

  it('rejects other SQLSTATEs', () => {
    expect(isUniqueViolation(Object.assign(new Error('fk'), { code: '23503' }))).toBe(false);
  });

  it('rejects values that are not errors', () => {
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation('23505')).toBe(false);
  });
});
