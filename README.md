# Realtime Chat (WebSockets)

![CI](https://github.com/PetreCostin/realtime-chat-websocket/actions/workflows/ci.yml/badge.svg)

A full-stack real-time chat. The server is **Node.js + TypeScript** on the `ws` library, and the client is plain HTML/CSS/JS with no framework. It handles the parts that make real-time apps hard: **presence, dead-connection detection, reconnection, rate limiting and input validation**.

## Features

- Chat rooms with unique nicknames per room (case-insensitive)
- **Message history:** new members get the last 50 messages (ring buffer)
- **Presence:** live "who's online" list, with join and leave notices
- **Typing indicators**, throttled on the server to one per second per user
- **Heartbeats:** the server pings every 30s and drops clients that don't answer (closed laptops, lost Wi-Fi), so nobody stays "online" forever
- **Auto-reconnect** in the browser with exponential backoff (0.5s up to 10s), then rejoins the room
- **Rate limiting** per connection (token bucket, 5 msgs/s with a burst of 10)
- **Validated protocol:** every client message is checked with a Zod discriminated union, and payloads are capped at 4 KB
- **XSS-safe client:** messages are rendered with `textContent`, never `innerHTML`
- Static file server with path-traversal protection, plus a `/health` endpoint

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000 in two browser windows and chat with yourself.

## Protocol

Client → server:

```json
{ "type": "join", "room": "general", "name": "Ana" }
{ "type": "message", "text": "Salut!" }
{ "type": "typing" }
{ "type": "leave" }
```

Server → client:

```json
{ "type": "joined", "room": "general", "name": "Ana", "users": ["Ana"], "history": [] }
{ "type": "message", "message": { "id": 1, "user": "Ana", "text": "Salut!", "ts": "2026-12-11T10:00:00.000Z" } }
{ "type": "presence", "users": ["Ana", "Mihai"], "joined": "Mihai" }
{ "type": "typing", "user": "Mihai" }
{ "type": "error", "error": "You are sending messages too fast" }
```

## Architecture

```
public/            browser client (index.html, app.js, style.css)
src/
  protocol.ts      message types and Zod validation
  rooms.ts         RoomManager: members, nicknames, history (no I/O, unit tested)
  rateLimiter.ts   token bucket
  chatServer.ts    HTTP + WebSocket server, heartbeat, broadcasting
  server.ts        entry point, graceful shutdown
tests/             14 tests: unit tests + integration tests with real WebSocket clients
```

Room logic is kept separate from networking. `RoomManager<T>` is generic over the connection type, so it can be tested without sockets.

**Scaling further:** this version keeps state in memory on one server. To run several instances behind a load balancer, broadcast through Redis Pub/Sub and store history in Redis or Postgres. The `broadcast` function is the only place that would change.

## Testing

```bash
npm test
```

## License

MIT
