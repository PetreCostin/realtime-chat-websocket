import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { clientMessage, type ServerMessage } from './protocol.js';
import { TokenBucket } from './rateLimiter.js';
import { RoomManager } from './rooms.js';

export interface ChatServerOptions {
  port?: number;
  heartbeatMs?: number;
  /** Messages per second per connection, and the burst allowance. */
  rateLimit?: { perSecond: number; burst: number };
  maxPayloadBytes?: number;
}

interface Session {
  room?: string;
  name?: string;
  alive: boolean;
  limiter: TokenBucket;
  lastTyping: number;
}

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

export function createChatServer(options: ChatServerOptions = {}) {
  const { heartbeatMs = 30_000, rateLimit = { perSecond: 5, burst: 10 }, maxPayloadBytes = 4096 } = options;
  const rooms = new RoomManager<WebSocket>();
  const sessions = new Map<WebSocket, Session>();

  // --- static files for the browser client -------------------------------
  const http: Server = createServer(async (req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', connections: sessions.size, rooms: rooms.roomCount() }));
      return;
    }
    const path = normalize(join(PUBLIC_DIR, req.url === '/' ? 'index.html' : (req.url ?? '')));
    if (!path.startsWith(PUBLIC_DIR)) {
      res.writeHead(403).end(); // block ../ path traversal
      return;
    }
    try {
      const body = await readFile(path);
      res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });

  // --- WebSocket handling -------------------------------------------------
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: maxPayloadBytes });

  const send = (ws: WebSocket, msg: ServerMessage) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  const broadcast = (room: string, msg: ServerMessage, except?: WebSocket) => {
    const data = JSON.stringify(msg);
    for (const client of rooms.connections(room)) {
      if (client !== except && client.readyState === WebSocket.OPEN) client.send(data);
    }
  };

  const leaveRoom = (ws: WebSocket, session: Session) => {
    if (!session.room) return;
    const name = rooms.leave(session.room, ws);
    if (name) broadcast(session.room, { type: 'presence', users: rooms.users(session.room), left: name });
    session.room = undefined;
    session.name = undefined;
  };

  const handle = (ws: WebSocket, session: Session, raw: RawData) => {
    if (!session.limiter.tryTake()) {
      send(ws, { type: 'error', error: 'You are sending messages too fast' });
      return;
    }

    let json: unknown;
    try {
      json = JSON.parse(raw.toString());
    } catch {
      send(ws, { type: 'error', error: 'Messages must be JSON' });
      return;
    }
    const parsed = clientMessage.safeParse(json);
    if (!parsed.success) {
      send(ws, { type: 'error', error: parsed.error.issues[0]?.message ?? 'Invalid message' });
      return;
    }
    const msg = parsed.data;

    switch (msg.type) {
      case 'join': {
        leaveRoom(ws, session);
        try {
          const { users, history } = rooms.join(msg.room, ws, msg.name);
          session.room = msg.room;
          session.name = msg.name;
          send(ws, { type: 'joined', room: msg.room, name: msg.name, users, history });
          broadcast(msg.room, { type: 'presence', users, joined: msg.name }, ws);
        } catch (err) {
          send(ws, { type: 'error', error: (err as Error).message });
        }
        break;
      }
      case 'message': {
        if (!session.room || !session.name) {
          send(ws, { type: 'error', error: 'Join a room first' });
          return;
        }
        const message = rooms.post(session.room, session.name, msg.text);
        broadcast(session.room, { type: 'message', message });
        break;
      }
      case 'typing': {
        // Throttle typing notifications to one per second per user.
        const now = Date.now();
        if (session.room && session.name && now - session.lastTyping > 1000) {
          session.lastTyping = now;
          broadcast(session.room, { type: 'typing', user: session.name }, ws);
        }
        break;
      }
      case 'leave':
        leaveRoom(ws, session);
        break;
    }
  };

  wss.on('connection', (ws) => {
    const session: Session = {
      alive: true,
      limiter: new TokenBucket(rateLimit.perSecond, rateLimit.burst),
      lastTyping: 0,
    };
    sessions.set(ws, session);

    ws.on('pong', () => (session.alive = true));
    ws.on('message', (raw) => handle(ws, session, raw));
    ws.on('close', () => {
      leaveRoom(ws, session);
      sessions.delete(ws);
    });
    ws.on('error', () => ws.terminate());
  });

  // Heartbeat: drop connections that stopped answering pings (closed laptop,
  // lost Wi-Fi). Without this, dead users would stay "online" forever.
  const heartbeat = setInterval(() => {
    for (const [ws, session] of sessions) {
      if (!session.alive) {
        ws.terminate();
        continue;
      }
      session.alive = false;
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();

  return {
    http,
    wss,
    rooms,
    listen(port = options.port ?? 3000): Promise<number> {
      return new Promise((resolve) => {
        http.listen(port, () => {
          const address = http.address();
          resolve(typeof address === 'object' && address ? address.port : port);
        });
      });
    },
    close(): Promise<void> {
      clearInterval(heartbeat);
      for (const ws of sessions.keys()) ws.terminate();
      return new Promise((resolve) => wss.close(() => http.close(() => resolve())));
    },
  };
}
