import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createChatServer } from '../src/chatServer.js';
import type { ServerMessage } from '../src/protocol.js';

let chat: ReturnType<typeof createChatServer>;
let url: string;
const clients: TestClient[] = [];

/** A WebSocket client that queues incoming messages so tests can await them. */
class TestClient {
  private queue: ServerMessage[] = [];
  private waiters: ((m: ServerMessage) => void)[] = [];
  readonly ws: WebSocket;

  constructor(address: string, options: { autoPong?: boolean } = {}) {
    this.ws = new WebSocket(address, options);
    this.ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerMessage;
      const waiter = this.waiters.shift();
      if (waiter) waiter(msg);
      else this.queue.push(msg);
    });
    clients.push(this);
  }

  opened() {
    return new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(msg: unknown) {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  next(): Promise<ServerMessage> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for a message')), 2000);
      this.waiters.push((m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });
  }

  /** Waits for the next message of a given type, skipping others. */
  async nextOf<T extends ServerMessage['type']>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
    for (;;) {
      const msg = await this.next();
      if (msg.type === type) return msg as Extract<ServerMessage, { type: T }>;
    }
  }
}

async function join(name: string, room = 'general') {
  const client = new TestClient(url);
  await client.opened();
  client.send({ type: 'join', room, name });
  const joined = await client.nextOf('joined');
  return { client, joined };
}

beforeEach(async () => {
  chat = createChatServer({ rateLimit: { perSecond: 50, burst: 50 } });
  const port = await chat.listen(0);
  url = `ws://localhost:${port}/ws`;
});

afterEach(async () => {
  clients.splice(0).forEach((c) => c.ws.close());
  await chat.close();
});

describe('chat server', () => {
  it('joins a room and receives the member list', async () => {
    await join('Ana');
    const { joined } = await join('Mihai');
    expect(joined).toMatchObject({ room: 'general', users: ['Ana', 'Mihai'], history: [] });
  });

  it('broadcasts messages to everyone in the room only', async () => {
    const ana = (await join('Ana')).client;
    const mihai = (await join('Mihai')).client;
    const other = (await join('Ioana', 'other-room')).client;

    ana.send({ type: 'message', text: '  Salut!  ' });

    const [a, m] = await Promise.all([ana.nextOf('message'), mihai.nextOf('message')]);
    expect(a.message).toMatchObject({ user: 'Ana', text: 'Salut!' });
    expect(m.message.id).toBe(a.message.id);

    other.send({ type: 'message', text: 'only here' });
    expect((await other.nextOf('message')).message.text).toBe('only here');
  });

  it('sends recent history to new members', async () => {
    const ana = (await join('Ana')).client;
    ana.send({ type: 'message', text: 'first' });
    ana.send({ type: 'message', text: 'second' });
    await ana.nextOf('message');
    await ana.nextOf('message');

    const { joined } = await join('Late');
    expect(joined.history.map((m) => m.text)).toEqual(['first', 'second']);
  });

  it('announces presence changes', async () => {
    const ana = (await join('Ana')).client;
    const mihai = (await join('Mihai')).client;
    expect(await ana.nextOf('presence')).toMatchObject({ joined: 'Mihai', users: ['Ana', 'Mihai'] });

    mihai.ws.close();
    expect(await ana.nextOf('presence')).toMatchObject({ left: 'Mihai', users: ['Ana'] });
  });

  it('relays typing indicators to others', async () => {
    const ana = (await join('Ana')).client;
    const mihai = (await join('Mihai')).client;
    mihai.send({ type: 'typing' });
    expect(await ana.nextOf('typing')).toEqual({ type: 'typing', user: 'Mihai' });
  });

  it('rejects taken nicknames, invalid input and messages before joining', async () => {
    await join('Ana');
    const client = new TestClient(url);
    await client.opened();

    client.send({ type: 'message', text: 'hi' });
    expect((await client.nextOf('error')).error).toMatch(/Join a room first/);

    client.send({ type: 'join', room: 'general', name: 'ANA' });
    expect((await client.nextOf('error')).error).toMatch(/already taken/);

    client.send({ type: 'join', room: 'bad room!', name: 'Bob' });
    expect((await client.nextOf('error')).error).toMatch(/room must be/);

    client.send('not json');
    expect((await client.nextOf('error')).error).toBe('Messages must be JSON');

    client.send({ type: 'hack' });
    expect((await client.nextOf('error')).error).toBeTruthy();
  });

  it('rate limits fast senders', async () => {
    await chat.close();
    chat = createChatServer({ rateLimit: { perSecond: 1, burst: 3 } });
    url = `ws://localhost:${await chat.listen(0)}/ws`;

    const ana = (await join('Ana')).client; // the join used 1 token
    for (let i = 0; i < 4; i++) ana.send({ type: 'message', text: `spam ${i}` });
    expect((await ana.nextOf('error')).error).toMatch(/too fast/);
  });

  it('terminates connections that stop answering pings', async () => {
    await chat.close();
    chat = createChatServer({ heartbeatMs: 50 });
    url = `ws://localhost:${await chat.listen(0)}/ws`;

    // A "dead" client: autoPong=false means it never answers the server's pings.
    const client = new TestClient(url, { autoPong: false });
    await client.opened();
    client.send({ type: 'join', room: 'general', name: 'Ana' });
    await client.nextOf('joined');
    expect(chat.rooms.users('general')).toEqual(['Ana']);

    const closed = await new Promise<boolean>((resolve) => {
      client.ws.once('close', () => resolve(true));
      setTimeout(() => resolve(false), 1500);
    });
    expect(closed).toBe(true);
    await expect.poll(() => chat.rooms.users('general')).toEqual([]);
  });

  it('serves the browser client and blocks path traversal', async () => {
    const base = url.replace('ws://', 'http://').replace('/ws', '');
    const page = await fetch(base + '/');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Realtime Chat');
    expect((await fetch(base + '/health')).status).toBe(200);
    expect((await fetch(base + '/../package.json')).status).not.toBe(200);
  });
});
