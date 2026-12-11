import { describe, expect, it } from 'vitest';
import { TokenBucket } from '../src/rateLimiter.js';
import { HISTORY_SIZE, RoomManager } from '../src/rooms.js';

describe('RoomManager', () => {
  it('tracks members per room, sorted by name', () => {
    const rooms = new RoomManager<object>();
    rooms.join('general', {}, 'Mihai');
    const { users } = rooms.join('general', {}, 'Ana');
    rooms.join('random', {}, 'Ioana');

    expect(users).toEqual(['Ana', 'Mihai']);
    expect(rooms.users('random')).toEqual(['Ioana']);
  });

  it('rejects duplicate nicknames in the same room, ignoring case', () => {
    const rooms = new RoomManager<object>();
    rooms.join('general', {}, 'Ana');
    expect(() => rooms.join('general', {}, 'ana')).toThrow(/already taken/);
    expect(() => rooms.join('other', {}, 'ana')).not.toThrow();
  });

  it('deletes empty rooms', () => {
    const rooms = new RoomManager<object>();
    const conn = {};
    rooms.join('general', conn, 'Ana');
    expect(rooms.leave('general', conn)).toBe('Ana');
    expect(rooms.roomCount()).toBe(0);
    expect(rooms.leave('general', conn)).toBeUndefined();
  });

  it(`keeps only the last ${HISTORY_SIZE} messages`, () => {
    const rooms = new RoomManager<object>();
    rooms.join('general', {}, 'Ana');
    for (let i = 1; i <= HISTORY_SIZE + 10; i++) rooms.post('general', 'Ana', `msg ${i}`);

    const { history } = rooms.join('general', {}, 'Late Joiner');
    expect(history).toHaveLength(HISTORY_SIZE);
    expect(history[0]!.text).toBe('msg 11');
    expect(history.at(-1)!.text).toBe(`msg ${HISTORY_SIZE + 10}`);
  });
});

describe('TokenBucket', () => {
  it('allows a burst, then refills over time', () => {
    let now = 0;
    const bucket = new TokenBucket(2, 3, () => now);
    expect([1, 2, 3, 4].map(() => bucket.tryTake())).toEqual([true, true, true, false]);

    now += 500; // +1 token
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
  });
});
