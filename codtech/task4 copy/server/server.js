import express from 'express';
import http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');

async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function docPath(id) {
  await ensureDataDir();
  return path.join(DATA_DIR, `${id}.json`);
}

async function loadDoc(id) {
  try {
    const p = await docPath(id);
    const raw = await fs.readFile(p, 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    // default new doc
    return { id, title: `Document ${id}`, language: 'markdown', content: '', version: 0, updatedAt: Date.now() };
  }
}

async function saveDoc(doc) {
  const p = await docPath(doc.id);
  await fs.writeFile(p, JSON.stringify(doc, null, 2), 'utf-8');
}

const app = express();
app.use(cors());
app.use(express.json());

app.get('/health', (_req, res) => res.json({ status: 'ok', uptime: process.uptime() }));

const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// In-memory presence map { roomId: { socketId: { name, color } } }
const presence = new Map();

io.on('connection', (socket) => {
  let roomId = null;
  let user = { name: 'Anonymous', color: '#888' };

  socket.on('join', async ({ docId, name, color }) => {
    roomId = String(docId || 'default');
    user = { name: name?.slice(0, 24) || 'Anonymous', color: color || '#888' };

    socket.join(roomId);

    // Load or init document
    const doc = await loadDoc(roomId);

    // Presence add
    if (!presence.has(roomId)) presence.set(roomId, {});
    const roomPresence = presence.get(roomId);
    roomPresence[socket.id] = user;

    // Send current doc & presence snapshot
    socket.emit('doc:init', doc);
    io.to(roomId).emit('presence:update', Object.values(roomPresence));
  });

  // Client proposes an update (debounced full-text with version guard)
  socket.on('doc:update', async ({ docId, content, title, language, version }) => {
    const id = String(docId || roomId || 'default');
    const current = await loadDoc(id);

    // If client's version is older than server, reject and resend authoritative copy
    if (typeof version !== 'number' || version < current.version) {
      socket.emit('doc:reject', current);
      return;
    }

    const next = {
      ...current,
      title: typeof title === 'string' ? title.slice(0, 120) : current.title,
      language: typeof language === 'string' ? language.slice(0, 24) : current.language,
      content: String(content ?? current.content),
      version: current.version + 1,
      updatedAt: Date.now(),
    };

    await saveDoc(next);
    io.to(id).emit('doc:apply', next);
  });

  // Cursor/selection broadcast (ephemeral)
  socket.on('cursor:update', ({ docId, cursor }) => {
    const id = String(docId || roomId || 'default');
    socket.to(id).emit('cursor:peer', { socketId: socket.id, user, cursor });
  });

  socket.on('disconnect', () => {
    if (roomId && presence.has(roomId)) {
      const roomPresence = presence.get(roomId);
      delete roomPresence[socket.id];
      io.to(roomId).emit('presence:update', Object.values(roomPresence));
    }
  });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => console.log(`Realtime server on http://localhost:${PORT}`));