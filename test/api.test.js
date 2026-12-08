const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server');

let server;
let base;

before(async () => {
  server = createServer({ dbFile: ':memory:' });
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

async function call(path, method = 'GET', body, token) {
  const response = await fetch(base + path, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, data: text && response.headers.get('content-type').includes('json') ? JSON.parse(text) : text };
}

const register = async (email) => (await call('/api/register', 'POST', { email, password: 'test-password' })).data.token;

test('rejects requests without a valid token', async () => {
  assert.equal((await call('/api/tasks')).status, 401);
  assert.equal((await call('/api/tasks', 'GET', undefined, 'fake.token')).status, 401);
});

test('register, login and duplicate email', async () => {
  const account = { email: 'ana@example.test', password: 'test-password' };
  assert.equal((await call('/api/register', 'POST', account)).status, 201);
  assert.equal((await call('/api/register', 'POST', account)).status, 409);
  assert.equal((await call('/api/login', 'POST', account)).status, 200);
  assert.equal((await call('/api/login', 'POST', { ...account, password: 'wrong-password' })).status, 401);
});

test('full task CRUD, isolated per user', async () => {
  const owner = await register('owner@example.test');
  const other = await register('other@example.test');

  const created = await call('/api/tasks', 'POST', { title: 'Write docs' }, owner);
  assert.equal(created.status, 201);
  const url = `/api/tasks/${created.data.id}`;

  assert.equal((await call(url, 'PUT', { status: 'done' }, owner)).data.status, 'done');
  assert.equal((await call(url, 'PUT', { status: 'nope' }, owner)).status, 400);
  assert.deepEqual((await call('/api/tasks', 'GET', undefined, other)).data, []);
  assert.equal((await call(url, 'DELETE', undefined, other)).status, 404);
  assert.equal((await call(url, 'DELETE', undefined, owner)).status, 204);
});

test('validates input and serves the front end', async () => {
  const token = await register('val@example.test');
  assert.equal((await call('/api/tasks', 'POST', { title: '  ' }, token)).status, 400);
  assert.equal((await call('/')).status, 200);
});
