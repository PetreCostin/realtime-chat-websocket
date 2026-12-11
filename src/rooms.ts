import type { ChatMessage } from './protocol.js';

export const HISTORY_SIZE = 50;

interface Room<T> {
  members: Map<T, string>; // connection -> nickname
  history: ChatMessage[];
}

/**
 * Pure room bookkeeping with no networking, so it is easy to unit test.
 * T is the connection type (a WebSocket in production, any object in tests).
 */
export class RoomManager<T> {
  private rooms = new Map<string, Room<T>>();
  private nextId = 1;

  join(roomName: string, conn: T, name: string): { users: string[]; history: ChatMessage[] } {
    const room = this.rooms.get(roomName) ?? { members: new Map(), history: [] };
    const taken = [...room.members.values()].some((n) => n.toLowerCase() === name.toLowerCase());
    if (taken) {
      throw new Error(`The name "${name}" is already taken in #${roomName}`);
    }
    room.members.set(conn, name);
    this.rooms.set(roomName, room);
    return { users: this.users(roomName), history: [...room.history] };
  }

  /** Removes a connection. Empty rooms are deleted to free memory. */
  leave(roomName: string, conn: T): string | undefined {
    const room = this.rooms.get(roomName);
    const name = room?.members.get(conn);
    if (!room || name === undefined) return undefined;

    room.members.delete(conn);
    if (room.members.size === 0) this.rooms.delete(roomName);
    return name;
  }

  /** Stores a message in the room history, a ring buffer of the last HISTORY_SIZE messages. */
  post(roomName: string, user: string, text: string, now = new Date()): ChatMessage {
    const room = this.rooms.get(roomName);
    if (!room) throw new Error(`Room #${roomName} does not exist`);

    const message = { id: this.nextId++, user, text, ts: now.toISOString() };
    room.history.push(message);
    if (room.history.length > HISTORY_SIZE) room.history.shift();
    return message;
  }

  users(roomName: string): string[] {
    const room = this.rooms.get(roomName);
    return room ? [...room.members.values()].sort((a, b) => a.localeCompare(b)) : [];
  }

  connections(roomName: string): T[] {
    return [...(this.rooms.get(roomName)?.members.keys() ?? [])];
  }

  roomCount(): number {
    return this.rooms.size;
  }
}
