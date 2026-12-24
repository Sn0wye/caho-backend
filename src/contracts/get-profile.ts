import { userSchema } from '@/schemas';

export const getProfileResponse = userSchema.omit({ password: true });
