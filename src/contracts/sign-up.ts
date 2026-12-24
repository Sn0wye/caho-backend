import { userSchema } from '@/schemas';
import { z } from 'zod';
import { passwordField, usernameField } from './credentials';

export const signUpRequest = z.object({
  username: usernameField,
  password: passwordField
});

export const signUpResponse = userSchema.omit({ password: true });
