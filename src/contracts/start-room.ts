import { z } from 'zod';

export const startRoom = z.object({
  roomCode: z.string().min(1)
});
