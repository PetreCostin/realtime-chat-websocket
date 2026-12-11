// Browser client. Uses textContent everywhere (never innerHTML), so chat
// messages can't inject HTML or scripts (no XSS).

const $ = (id) => document.getElementById(id);
let socket;
let joinInfo;
let retryDelay = 500;
let typingTimer;

function connect() {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${protocol}://${location.host}/ws`);
  setStatus('connecting…');

  socket.addEventListener('open', () => {
    setStatus('online');
    retryDelay = 500;
    if (joinInfo) socket.send(JSON.stringify({ type: 'join', ...joinInfo }));
  });

  socket.addEventListener('message', (event) => render(JSON.parse(event.data)));

  // Reconnect with exponential backoff (max 10s) and rejoin the room.
  socket.addEventListener('close', () => {
    setStatus('reconnecting…');
    setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 10_000);
  });
}

function render(msg) {
  switch (msg.type) {
    case 'joined':
      $('join-form').hidden = true;
      $('chat').hidden = false;
      $('room-title').textContent = `#${msg.room}`;
      $('messages').replaceChildren();
      msg.history.forEach(addMessage);
      setUsers(msg.users);
      $('message').focus();
      break;
    case 'message':
      addMessage(msg.message);
      $('typing').textContent = '';
      break;
    case 'presence':
      setUsers(msg.users);
      if (msg.joined) addNotice(`${msg.joined} joined`);
      if (msg.left) addNotice(`${msg.left} left`);
      break;
    case 'typing':
      $('typing').textContent = `${msg.user} is typing…`;
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => ($('typing').textContent = ''), 2000);
      break;
    case 'error':
      if ($('chat').hidden) $('join-error').textContent = msg.error;
      else addNotice(msg.error, true);
      break;
  }
}

function addMessage({ user, text, ts }) {
  const li = document.createElement('li');
  li.className = user === joinInfo?.name ? 'mine' : '';
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = `${user} · ${new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const body = document.createElement('p');
  body.textContent = text;
  li.append(meta, body);
  $('messages').append(li);
  li.scrollIntoView({ block: 'end' });
}

function addNotice(text, isError = false) {
  const li = document.createElement('li');
  li.className = isError ? 'notice error' : 'notice';
  li.textContent = text;
  $('messages').append(li);
}

function setUsers(users) {
  $('users').replaceChildren(
    ...users.map((u) => Object.assign(document.createElement('li'), { textContent: u })),
  );
}

function setStatus(text) {
  $('status').textContent = text;
}

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  $('join-error').textContent = '';
  joinInfo = { name: $('name').value.trim(), room: $('room').value.trim().toLowerCase() };
  socket.send(JSON.stringify({ type: 'join', ...joinInfo }));
});

$('message-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('message').value.trim();
  if (!text) return;
  socket.send(JSON.stringify({ type: 'message', text }));
  $('message').value = '';
});

$('message').addEventListener('input', () => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'typing' }));
});

connect();
