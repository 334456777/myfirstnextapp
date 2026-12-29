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
export const empty = () => ({ meta: { ...DEFAULT_META }, transactions: [] });

/** Coerce arbitrary input into the canonical statement shape. */
export function normalize(input) {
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
export const isWritable = (body) =>
  isRecord(body) && isRecord(body.meta) && Array.isArray(body.transactions);

// ── D1 I/O ────────────────────────────────────────────────────────────────────

/** Read + normalize the stored statement. No row yet yields an empty statement. */
export async function read(db) {
  const row = await db.prepare("SELECT json FROM statement WHERE id = 1").first();
  return row ? normalize(JSON.parse(row.json)) : empty();
}

/** Like read(), but never throws — for paths that must render regardless. */
export async function readOrEmpty(db) {
  try {
    return await read(db);
  } catch (err) {
    console.error("[statement] read failed:", err);
    return empty();
  }
}

/** Normalize, stamp updatedAt, and persist in one statement. Returns the persisted object. */
export async function write(db, input) {
  const statement = { ...normalize(input), updatedAt: new Date().toISOString() };
  await db
    .prepare(
      "INSERT INTO statement (id, json, updated_at) VALUES (1, ?1, ?2) " +
        "ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
    )
    .bind(JSON.stringify(statement), statement.updatedAt)
    .run();
  return statement;
}
