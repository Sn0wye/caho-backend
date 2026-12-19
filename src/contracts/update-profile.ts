import { type UserSchema, userSchema } from '@/schemas';
import { z } from 'zod';
import { USERNAME_MAX_LENGTH } from './credentials';

// Width of the users.email and users.avatar_url columns: past it Postgres
// refused the write and the client got a 500 instead of a 400.
const PROFILE_COLUMN_MAX_LENGTH = 255;

/**
 * Whether `value` is an https URL. Every Player at the table loads the avatar,
 * and `z.string().url()` alone also took `javascript:` and `data:` URLs.
 *
 * @example
 * isHttpsUrl('https://avatars.githubusercontent.com/u/1'); // true
 */
export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export const updateProfileRequest = z.object({
  avatarUrl: z
    .string()
    .max(PROFILE_COLUMN_MAX_LENGTH)
    .url()
    .refine(isHttpsUrl, value => ({
      message: `A URL do avatar deve começar com https:// (recebido: ${value.slice(0, 32)}).`
    }))
    .nullable(),
  // Password accounts start without an email, so it stays optional.
  email: z.string().trim().max(PROFILE_COLUMN_MAX_LENGTH).email().nullable(),
  username: z.string().trim().min(1).max(USERNAME_MAX_LENGTH)
});

export type UpdateProfileRequest = z.infer<typeof updateProfileRequest>;

export const updateProfileResponse = userSchema.omit({ password: true });

/**
 * The conflict a profile update hit: the username if that is what's taken,
 * otherwise the email.
 *
 * @example
 * profileConflictMessage(existing, 'neo'); // 'Esse nome de usuário já está em uso.'
 */
export function profileConflictMessage(
  taken: Pick<UserSchema, 'username'>,
  username: string
): string {
  return taken.username === username
    ? 'Esse nome de usuário já está em uso.'
    : 'Esse email já está em uso.';
}
