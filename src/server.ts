import { createChatServer } from './chatServer.js';

const chat = createChatServer();
const port = await chat.listen(Number(process.env.PORT ?? 3000));
console.log(`Chat running at http://localhost:${port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await chat.close();
    process.exit(0);
  });
}
