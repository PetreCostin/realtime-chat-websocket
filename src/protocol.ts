import { z } from 'zod';

export const MAX_MESSAGE_LENGTH = 1000;

const roomName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{1,32}$/, 'room must be 1-32 letters, digits or dashes');

const nickname = z
  .string()
  .trim()
  .min(2, 'name must have at least 2 characters')
  .max(24, 'name must have at most 24 characters');

/** Messages the client may send. Anything else is rejected. */
export const clientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), room: roomName, name: nickname }),
  z.object({ type: z.literal('message'), text: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH) }),
  z.object({ type: z.literal('typing') }),
  z.object({ type: z.literal('leave') }),
]);

export type ClientMessage = z.infer<typeof clientMessage>;

export interface ChatMessage {
  id: number;
  user: string;
  text: string;
  ts: string;
}

/** Messages the server sends. */
export type ServerMessage =
  | { type: 'joined'; room: string; name: string; users: string[]; history: ChatMessage[] }
  | { type: 'message'; message: ChatMessage }
  | { type: 'presence'; users: string[]; joined?: string; left?: string }
  | { type: 'typing'; user: string }
  | { type: 'error'; error: string };
