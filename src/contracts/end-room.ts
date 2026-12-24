import { z } from 'zod';

export const endRoom = z.object({
  roomCode: z.string().min(1)
});
