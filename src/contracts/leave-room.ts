import { z } from 'zod';

export const leaveRoom = z.object({
  roomCode: z.string().min(1)
});
