import { describe, expect, it } from 'bun:test';
import { isUniqueViolation } from './unique-violation';

describe('isUniqueViolation', () => {
  it('rejects other SQLSTATEs', () => {
    expect(
      isUniqueViolation(Object.assign(new Error('fk'), { code: '23503' }))
    ).toBe(false);
  });
});
