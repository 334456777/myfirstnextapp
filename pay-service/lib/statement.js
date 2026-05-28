'use strict';

const fs = require('fs/promises');
const path = require('path');

/**
 * The canonical statement shape:
 *   { meta: { accountNumber: string, beginningBalance: number },
 *     transactions: Array<{ id: number, desc: string, amount: number }>,
 *     updatedAt?: string }
 *
 * Everything that crosses a trust boundary (disk, request body) is funnelled
 * through normalize() so the rest of the app can assume this shape holds.
 */

const DEFAULT_META = Object.freeze({ accountNumber: '000000000000', beginningBalance: 0 });

/** Absolute path of the JSON data file (honors MONTHLY_STATEMENT_DATA_PATH). */
function dataFile() {
  const configured = process.env.MONTHLY_STATEMENT_DATA_PATH?.trim();
  return configured
    ? path.resolve(configured)
    : path.join(__dirname, '..', 'data', 'monthly-statement.json');
}

// ── Coercion primitives ───────────────────────────────────────────────────────

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toText = (value, fallback) =>
  typeof value === 'string' ? value.slice(0, 500) : fallback;

function toNumber(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[^\d.-]/g, ''));
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

// ── Public helpers ────────────────────────────────────────────────────────────

/** A fresh, valid, empty statement. */
const empty = () => ({ meta: { ...DEFAULT_META }, transactions: [] });

/** Coerce arbitrary input into the canonical statement shape. */
function normalize(input) {
  const root = isRecord(input) ? input : {};
  const meta = isRecord(root.meta) ? root.meta : {};
  const rawTransactions = Array.isArray(root.transactions) ? root.transactions : [];

  return {
    meta: {
      accountNumber: toText(meta.accountNumber, DEFAULT_META.accountNumber),
      beginningBalance: toNumber(meta.beginningBalance, DEFAULT_META.beginningBalance),
    },
    transactions: rawTransactions.map((item, index) => {
      const tx = isRecord(item) ? item : {};
      return {
        id: Math.trunc(toNumber(tx.id, index + 1)),
        desc: toText(tx.desc, ''),
        amount: toNumber(tx.amount, 0),
      };
    }),
    ...(typeof root.updatedAt === 'string' ? { updatedAt: root.updatedAt } : {}),
  };
}

/**
 * Whether a request body is structurally a statement worth persisting.
 * Rejecting up front stops an empty/garbage PUT from silently overwriting
 * real data with defaults via normalize().
 */
const isWritable = (body) =>
  isRecord(body) && isRecord(body.meta) && Array.isArray(body.transactions);

// ── Disk I/O ──────────────────────────────────────────────────────────────────

/**
 * Read + normalize the stored statement.
 * A missing file yields an empty statement; any other error propagates.
 */
async function read() {
  try {
    return normalize(JSON.parse(await fs.readFile(dataFile(), 'utf-8')));
  } catch (err) {
    if (err.code === 'ENOENT') return empty();
    throw err;
  }
}

/** Like read(), but never throws — for paths that must render regardless. */
async function readOrEmpty() {
  try {
    return await read();
  } catch (err) {
    console.error('[statement] read failed:', err);
    return empty();
  }
}

/**
 * Normalize, stamp updatedAt, and atomically persist (temp file + rename so a
 * crash mid-write can't leave a truncated file). Returns the persisted object.
 */
async function write(input) {
  const file = dataFile();
  const statement = { ...normalize(input), updatedAt: new Date().toISOString() };

  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(statement, null, 2)}\n`, 'utf-8');
  await fs.rename(tmp, file);

  return statement;
}

module.exports = { dataFile, empty, normalize, isWritable, read, readOrEmpty, write };
