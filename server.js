'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const STATUSES = ['pending', 'in_progress', 'done'];
const STATIC = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function openDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
    );
  `);
  return db;
}

// Passwords are stored as salt:hash using scrypt.
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Signed token: base64url(payload).hmac
function createTokens(secret) {
  const sign = (data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return {
    issue(userId) {
      const data = Buffer.from(JSON.stringify({ userId, exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
      return `${data}.${sign(data)}`;
    },
    verify(token) {
      const [data, signature] = String(token).split('.');
      if (!data || !signature || !safeEqual(signature, sign(data))) return null;
      const payload = JSON.parse(Buffer.from(data, 'base64url').toString());
      return payload.exp > Date.now() ? payload.userId : null;
    },
  };
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) throw new HttpError(413, 'Body too large');
  }
  try {
    const parsed = JSON.parse(body || '{}');
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // handled below
  }
  throw new HttpError(400, 'Invalid JSON');
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(data === undefined ? '' : JSON.stringify(data));
}

function validCredentials({ email, password }) {
  if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Invalid email');
  if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'Password needs 8+ characters');
  return { email: email.toLowerCase(), password };
}

function validTitle(title) {
  if (typeof title !== 'string' || !title.trim() || title.length > 200) throw new HttpError(400, 'Title must be 1-200 characters');
  return title.trim();
}

function createServer({ dbFile = 'tasks.db', secret = process.env.APP_SECRET || crypto.randomBytes(32) } = {}) {
  const db = openDatabase(dbFile);
  const tokens = createTokens(secret);

  async function api(req, res, url) {
    if (req.method === 'POST' && url === '/api/register') {
      const { email, password } = validCredentials(await readJson(req));
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Email already registered');
      const { lastInsertRowid } = db.prepare('INSERT INTO users (email, password) VALUES (?, ?)').run(email, hashPassword(password));
      return send(res, 201, { token: tokens.issue(Number(lastInsertRowid)) });
    }

    if (req.method === 'POST' && url === '/api/login') {
      const { email, password } = validCredentials(await readJson(req));
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!user || !safeEqual(user.password, hashPassword(password, user.password.split(':')[0]))) {
        throw new HttpError(401, 'Wrong email or password');
      }
      return send(res, 200, { token: tokens.issue(user.id) });
    }

    // Everything below requires a valid token.
    const userId = tokens.verify((req.headers.authorization || '').replace('Bearer ', ''));
    if (!userId) throw new HttpError(401, 'Not authenticated');

    if (url === '/api/tasks' && req.method === 'GET') {
      return send(res, 200, db.prepare('SELECT id, title, status FROM tasks WHERE user_id = ? ORDER BY id DESC').all(userId));
    }
    if (url === '/api/tasks' && req.method === 'POST') {
      const title = validTitle((await readJson(req)).title);
      const { lastInsertRowid } = db.prepare('INSERT INTO tasks (user_id, title) VALUES (?, ?)').run(userId, title);
      return send(res, 201, { id: Number(lastInsertRowid), title, status: 'pending' });
    }

    const match = url.match(/^\/api\/tasks\/(\d+)$/);
    if (match && (req.method === 'PUT' || req.method === 'DELETE')) {
      const id = Number(match[1]);
      const task = db.prepare('SELECT id, title, status FROM tasks WHERE id = ? AND user_id = ?').get(id, userId);
      if (!task) throw new HttpError(404, 'Task not found');

      if (req.method === 'DELETE') {
        db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
        return send(res, 204);
      }
      const body = await readJson(req);
      const title = body.title === undefined ? task.title : validTitle(body.title);
      const status = body.status === undefined ? task.status : body.status;
      if (!STATUSES.includes(status)) throw new HttpError(400, 'Invalid status');
      db.prepare('UPDATE tasks SET title = ?, status = ? WHERE id = ?').run(title, status, id);
      return send(res, 200, { id, title, status });
    }

    throw new HttpError(404, 'Not found');
  }

  const server = http.createServer(async (req, res) => {
    const url = req.url.split('?')[0];
    try {
      if (req.method === 'GET' && Object.hasOwn(STATIC, url)) {
        const [file, type] = STATIC[url];
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        return res.end(fs.readFileSync(path.join(__dirname, 'public', file)));
      }
      await api(req, res, url);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      send(res, error.status || 500, { error: error.status ? error.message : 'Internal error' });
    }
  });
  server.on('close', () => db.close());
  return server;
}

module.exports = { createServer };

if (require.main === module) {
  const port = process.env.PORT || 3000;
  createServer().listen(port, () => console.log(`Running on http://localhost:${port}`));
}
