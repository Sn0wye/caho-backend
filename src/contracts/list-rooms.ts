import { roomListingSchema } from '@/schemas';
import { z } from 'zod';

export const listRoomsResponse = z.array(roomListingSchema);
