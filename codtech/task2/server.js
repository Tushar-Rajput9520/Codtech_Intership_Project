import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

// --- Setup paths
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', 'data');
const BOOKS_FILE = path.join(DATA_DIR, 'books.json');

// --- Helpers: file storage
async function ensureDataFile() {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.access(BOOKS_FILE).catch(async () => {
      await fs.writeFile(BOOKS_FILE, JSON.stringify([], null, 2), 'utf-8');
    });
  } catch (err) {
    console.error('Failed to ensure data file:', err);
    throw err;
  }
}

async function loadBooks() {
  await ensureDataFile();
  const raw = await fs.readFile(BOOKS_FILE, 'utf-8');
  return JSON.parse(raw);
}

async function saveBooks(books) {
  await fs.writeFile(BOOKS_FILE, JSON.stringify(books, null, 2), 'utf-8');
}

// --- Validation
function isNonEmptyString(v) { return typeof v === 'string' && v.trim().length > 0; }
function isNonNegativeInt(v) { return Number.isInteger(v) && v >= 0; }

function validateBookPayload(payload, { partial = false } = {}) {
  const errors = [];
  const fields = ['title', 'author', 'isbn', 'quantity'];

  if (!partial) {
    for (const f of fields) {
      if (!(f in payload)) errors.push(`${f} is required`);
    }
  }

  if ('title' in payload && !isNonEmptyString(payload.title)) errors.push('title must be a non-empty string');
  if ('author' in payload && !isNonEmptyString(payload.author)) errors.push('author must be a non-empty string');
  if ('isbn' in payload && !isNonEmptyString(payload.isbn)) errors.push('isbn must be a non-empty string');
  if ('quantity' in payload && !isNonNegativeInt(payload.quantity)) errors.push('quantity must be a non-negative integer');

  return errors;
}

// --- App init
const app = express();
app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

// --- Versioned prefix
const api = express.Router();
app.use('/api/v1', api);

// --- Health
api.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// --- Books list w/ search + pagination
api.get('/books', async (req, res, next) => {
  try {
    const { search = '', page = '1', limit = '10' } = req.query;
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.max(1, Math.min(100, parseInt(limit, 10) || 10));

    const books = await loadBooks();
    const q = search.toString().toLowerCase();

    const filtered = q
      ? books.filter(b =>
          b.title.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          b.isbn.toLowerCase().includes(q)
        )
      : books;

    const total = filtered.length;
    const start = (p - 1) * l;
    const end = start + l;
    const pageItems = filtered.slice(start, end);

    res.json({ data: pageItems, meta: { total, page: p, limit: l } });
  } catch (err) { next(err); }
});

// --- Get one
api.get('/books/:id', async (req, res, next) => {
  try {
    const books = await loadBooks();
    const book = books.find(b => b.id === req.params.id);
    if (!book) return res.status(404).json({ error: { message: 'Book not found', code: 'NOT_FOUND' } });
    res.json({ data: book });
  } catch (err) { next(err); }
});

// --- Create
api.post('/books', async (req, res, next) => {
  try {
    const errors = validateBookPayload(req.body);
    if (errors.length) return res.status(400).json({ error: { message: errors.join('; '), code: 'VALIDATION_ERROR' } });

    const now = new Date().toISOString();
    const book = {
      id: crypto.randomUUID(),
      title: req.body.title.trim(),
      author: req.body.author.trim(),
      isbn: req.body.isbn.trim(),
      quantity: req.body.quantity,
      createdAt: now,
      updatedAt: now,
    };

    const books = await loadBooks();
    books.push(book);
    await saveBooks(books);
    res.status(201).json({ data: book });
  } catch (err) { next(err); }
});

// --- Replace (PUT)
api.put('/books/:id', async (req, res, next) => {
  try {
    const errors = validateBookPayload(req.body, { partial: false });
    if (errors.length) return res.status(400).json({ error: { message: errors.join('; '), code: 'VALIDATION_ERROR' } });

    const books = await loadBooks();
    const idx = books.findIndex(b => b.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: { message: 'Book not found', code: 'NOT_FOUND' } });

    const now = new Date().toISOString();
    const updated = {
      ...books[idx],
      title: req.body.title.trim(),
      author: req.body.author.trim(),
      isbn: req.body.isbn.trim(),
      quantity: req.body.quantity,
      updatedAt: now,
    };
    books[idx] = updated;
    await saveBooks(books);
    res.json({ data: updated });
  } catch (err) { next(err); }
});

// --- Partial update (PATCH)
api.patch('/books/:id', async (req, res, next) => {
  try {
    const errors = validateBookPayload(req.body, { partial: true });
    if (errors.length) return res.status(400).json({ error: { message: errors.join('; '), code: 'VALIDATION_ERROR' } });

    const books = await loadBooks();
    const idx = books.findIndex(b => b.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: { message: 'Book not found', code: 'NOT_FOUND' } });

    const now = new Date().toISOString();
    const curr = books[idx];
    const updated = {
      ...curr,
      ...(req.body.title !== undefined ? { title: req.body.title.trim() } : {}),
      ...(req.body.author !== undefined ? { author: req.body.author.trim() } : {}),
      ...(req.body.isbn !== undefined ? { isbn: req.body.isbn.trim() } : {}),
      ...(req.body.quantity !== undefined ? { quantity: req.body.quantity } : {}),
      updatedAt: now,
    };
    books[idx] = updated;
    await saveBooks(books);
    res.json({ data: updated });
  } catch (err) { next(err); }
});

// --- Delete
api.delete('/books/:id', async (req, res, next) => {
  try {
    const books = await loadBooks();
    const idx = books.findIndex(b => b.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: { message: 'Book not found', code: 'NOT_FOUND' } });
    books.splice(idx, 1);
    await saveBooks(books);
    res.status(204).send();
  } catch (err) { next(err); }
});

// --- Global error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: { message: 'Internal Server Error', code: 'INTERNAL_ERROR' } });
});

// --- Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Library API listening on http://localhost:${PORT}`);
});