'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('node:os');
const path = require('node:path');

const statement = require('./statement');

// ── normalize ──────────────────────────────────────────────────────────────────

test('normalize coerces string numbers and strips formatting', () => {
  const out = statement.normalize({
    meta: { accountNumber: 'ACME', beginningBalance: '74,633' },
    transactions: [{ id: '2', desc: 'Rent', amount: '1,200.50' }],
  });
  assert.equal(out.meta.beginningBalance, 74633);
  assert.equal(out.transactions[0].id, 2);
  assert.equal(out.transactions[0].amount, 1200.5);
});

test('normalize fills defaults for null / garbage input', () => {
  const out = statement.normalize(null);
  assert.equal(out.meta.accountNumber, '000000000000');
  assert.equal(out.meta.beginningBalance, 0);
  assert.deepEqual(out.transactions, []);
});

test('normalize assigns sequential ids when missing', () => {
  const out = statement.normalize({ meta: {}, transactions: [{ desc: 'a' }, { desc: 'b' }] });
  assert.deepEqual(out.transactions.map((t) => t.id), [1, 2]);
});

test('normalize replaces non-object transactions with safe defaults', () => {
  const out = statement.normalize({ meta: {}, transactions: [null, 'x', 42] });
  assert.equal(out.transactions.length, 3);
  for (const t of out.transactions) {
    assert.equal(t.desc, '');
    assert.equal(t.amount, 0);
  }
});

test('normalize caps over-long strings at 500 chars', () => {
  const out = statement.normalize({ meta: { accountNumber: 'a'.repeat(1000) }, transactions: [] });
  assert.equal(out.meta.accountNumber.length, 500);
});

test('normalize truncates fractional ids to integers', () => {
  const out = statement.normalize({ meta: {}, transactions: [{ id: 3.9, desc: 'x', amount: 1 }] });
  assert.equal(out.transactions[0].id, 3);
});

test('normalize keeps updatedAt only when it is a string', () => {
  assert.equal(
    statement.normalize({ meta: {}, transactions: [], updatedAt: '2026-01-01' }).updatedAt,
    '2026-01-01',
  );
  assert.ok(!('updatedAt' in statement.normalize({ meta: {}, transactions: [], updatedAt: 123 })));
});

// ── isWritable ─────────────────────────────────────────────────────────────────

test('isWritable accepts a structurally valid body', () => {
  assert.equal(statement.isWritable({ meta: {}, transactions: [] }), true);
});

test('isWritable rejects bodies that could clobber data with defaults', () => {
  assert.equal(statement.isWritable({ transactions: [] }), false); // missing meta
  assert.equal(statement.isWritable({ meta: {} }), false); // missing transactions
  assert.equal(statement.isWritable({ meta: {}, transactions: {} }), false); // not an array
  assert.equal(statement.isWritable(null), false);
  assert.equal(statement.isWritable([]), false);
});

// ── disk I/O (each test gets its own temp data file) ─────────────────────────────

let dir;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pay-stmt-'));
  process.env.MONTHLY_STATEMENT_DATA_PATH = path.join(dir, 'statement.json');
});

afterEach(async () => {
  delete process.env.MONTHLY_STATEMENT_DATA_PATH;
  await fs.rm(dir, { recursive: true, force: true });
});

test('read returns an empty statement when the file is missing', async () => {
  assert.deepEqual(await statement.read(), statement.empty());
});

test('write persists normalized data and read round-trips it', async () => {
  const saved = await statement.write({
    meta: { accountNumber: 'X', beginningBalance: '100' },
    transactions: [{ id: 1, desc: 'a', amount: '5,000' }],
  });
  assert.equal(saved.meta.beginningBalance, 100);
  assert.equal(saved.transactions[0].amount, 5000);
  assert.ok(saved.updatedAt, 'stamps updatedAt');

  assert.deepEqual(await statement.read(), saved);
});

test('write creates the data directory if it does not exist', async () => {
  process.env.MONTHLY_STATEMENT_DATA_PATH = path.join(dir, 'nested', 'deep', 'statement.json');
  await statement.write({ meta: {}, transactions: [] });
  const written = await fs.readFile(process.env.MONTHLY_STATEMENT_DATA_PATH, 'utf-8');
  assert.ok(written.length > 0);
});

test('write leaves no .tmp file behind (atomic rename)', async () => {
  await statement.write({ meta: {}, transactions: [] });
  const files = await fs.readdir(dir);
  assert.ok(!files.some((f) => f.endsWith('.tmp')), `unexpected tmp file: ${files}`);
});

test('readOrEmpty swallows malformed JSON and returns empty', async (t) => {
  t.mock.method(console, 'error', () => {}); // silence + assert the logged warning
  await fs.writeFile(process.env.MONTHLY_STATEMENT_DATA_PATH, '{ not valid json', 'utf-8');
  assert.deepEqual(await statement.readOrEmpty(), statement.empty());
  assert.equal(console.error.mock.calls.length, 1);
});

test('read throws on malformed JSON so the API can surface a 500', async () => {
  await fs.writeFile(process.env.MONTHLY_STATEMENT_DATA_PATH, '{ broken', 'utf-8');
  await assert.rejects(() => statement.read());
});
