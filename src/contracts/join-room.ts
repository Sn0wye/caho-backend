import { sanitizedRoomSchema } from '@/schemas';
import { z } from 'zod';

export const joinRoomRequest = z.object({
  roomCode: z
    .string()
    .min(6)
    .max(6, {
      message: 'O código da sala deve ter 6 dígitos.'
    })
    .transform(value => value.toUpperCase()),
  password: z.string().or(z.null())
});

// The joined Room, without its password.
export const joinRoomResponse = sanitizedRoomSchema;
