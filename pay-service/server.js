'use strict';

const express = require('express');
const fs = require('fs/promises');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3003;

/**
 * Resolve the absolute path of the statement JSON file.
 * Honors MONTHLY_STATEMENT_DATA_PATH if set, otherwise falls back to ./data/monthly-statement.json.
 * @returns {string} absolute file path
 */
const dataFilePath = () => {
    const configured = process.env.MONTHLY_STATEMENT_DATA_PATH?.trim();
    return configured
        ? path.resolve(configured)
        : path.join(__dirname, 'data', 'monthly-statement.json');
};

// ── Normalization (mirrors monthlyStatement.ts logic) ───────────────────────

/**
 * Narrow an unknown value to a plain (non-array) object, else null.
 * @param {unknown} value
 * @returns {Record<string, unknown> | null}
 */
const asRecord = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return value;
};

/**
 * Coerce a value to a string ≤500 chars, or return fallback.
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
const toStr = (value, fallback) =>
    typeof value === 'string' ? value.slice(0, 500) : fallback;

/**
 * Coerce a value to a finite number. Strings have non-numeric chars stripped first.
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
const toNum = (value, fallback) => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const parsed = Number(value.replace(/[^\d.-]/g, ''));
        return Number.isFinite(parsed) ? parsed : fallback;
    }
    return fallback;
};

const DEFAULT_STATEMENT = {
    meta: { accountNumber: '000000000000', beginningBalance: 0 },
    transactions: [],
};

/**
 * Sanitize untrusted input into the persisted statement shape.
 * Guarantees: meta is well-formed, transactions is an array of normalized items.
 * Preserves updatedAt only if it was a string.
 * @param {unknown} input
 * @returns {{
 *   meta: { accountNumber: string, beginningBalance: number },
 *   transactions: Array<{ id: number, desc: string, amount: number }>,
 *   updatedAt?: string
 * }}
 */
function normalize(input) {
    const root = asRecord(input);
    if (!root) return JSON.parse(JSON.stringify(DEFAULT_STATEMENT));

    const rawMeta = asRecord(root.meta);
    const meta = {
        accountNumber: toStr(rawMeta?.accountNumber, DEFAULT_STATEMENT.meta.accountNumber),
        beginningBalance: toNum(rawMeta?.beginningBalance, DEFAULT_STATEMENT.meta.beginningBalance),
    };

    const rawTx = Array.isArray(root.transactions) ? root.transactions : [];
    const transactions = rawTx.map((item, index) => {
        const rec = asRecord(item);
        return {
            id: Math.trunc(toNum(rec?.id, index + 1)),
            desc: toStr(rec?.desc, ''),
            amount: toNum(rec?.amount, 0),
        };
    });

    return {
        meta,
        transactions,
        ...(typeof root.updatedAt === 'string' ? { updatedAt: root.updatedAt } : {}),
    };
}

// ── Month metadata (pre-rendered into HTML to avoid client-side FOUC) ───────

/**
 * Compute the current month's period labels for server-side injection.
 * Mirrors the client `month` IIFE's en-US formatting.
 * @returns {{periodStart:string, periodEnd:string, daysCount:number, monthName:string}}
 */
function getMonthMeta() {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const fmt = (d) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    return {
        periodStart: fmt(first),
        periodEnd: fmt(last),
        daysCount: last.getDate(),
        monthName: first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }).toUpperCase(),
    };
}

// ── Middleware ───────────────────────────────────────────────────────────────

app.use(express.json({ limit: '1mb' }));
// index:false prevents Express from blindly sending the raw HTML for /;
// we handle / ourselves so we can inject initial data into the page.
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

const privateHeaders = {
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Robots-Tag': 'noindex, nofollow',
};

// ── API routes ───────────────────────────────────────────────────────────────

app.get('/api/monthly-statement', async (_req, res) => {
    res.set(privateHeaders);
    const filePath = dataFilePath();
    try {
        const content = await fs.readFile(filePath, 'utf-8');
        res.json(normalize(JSON.parse(content)));
    } catch (err) {
        if (err.code === 'ENOENT') {
            res.json(JSON.parse(JSON.stringify(DEFAULT_STATEMENT)));
        } else {
            console.error('GET /api/monthly-statement error:', err);
            res.status(500).json({ error: 'Internal server error' });
        }
    }
});

app.put('/api/monthly-statement', async (req, res) => {
    res.set(privateHeaders);

    // Reject malformed bodies up front so a missing/empty payload can't
    // silently overwrite real data with DEFAULT_STATEMENT via normalize().
    // Require both meta (object) and transactions (array) to be present.
    if (!asRecord(req.body) || !asRecord(req.body.meta) || !Array.isArray(req.body.transactions)) {
        return res.status(400).json({ error: 'Invalid request body' });
    }

    const filePath = dataFilePath();
    try {
        const normalized = { ...normalize(req.body), updatedAt: new Date().toISOString() };
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        const tmp = `${filePath}.${process.pid}.tmp`;
        await fs.writeFile(tmp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf-8');
        await fs.rename(tmp, filePath);
        res.json(normalized);
    } catch (err) {
        console.error('PUT /api/monthly-statement error:', err);
        res.status(500).json({ error: 'Save failed' });
    }
});

// ── SPA fallback with initial-data injection ────────────────────────────────

/**
 * Read the current statement data (normalized) or fall back to defaults.
 * @returns {Promise<{meta:object, transactions:Array, updatedAt?:string}>}
 */
async function readStatement() {
    try {
        const content = await fs.readFile(dataFilePath(), 'utf-8');
        return normalize(JSON.parse(content));
    } catch {
        return JSON.parse(JSON.stringify(DEFAULT_STATEMENT));
    }
}

app.get('*', async (_req, res) => {
    res.set(privateHeaders);
    const indexPath = path.join(__dirname, 'public', 'index.html');
    try {
        const html = await fs.readFile(indexPath, 'utf-8');
        const data  = await readStatement();
        const month = getMonthMeta();
        // Inject server-side data so the first paint needs zero API round-trips.
        // The JSON is safe — normalize() already sanitises all user-origin fields.
        // Month placeholders are replaced BEFORE the data JSON, so a transaction
        // desc that happens to contain "__MONTH_NAME__" etc. won't be substituted.
        const injected = html
            .replace('__PERIOD_START__', month.periodStart)
            .replace('__PERIOD_END__', month.periodEnd)
            .replace('__DAYS_COUNT__', String(month.daysCount))
            .replace('__MONTH_NAME__', month.monthName)
            .replace('__DATA_PLACEHOLDER__', JSON.stringify(data));
        res.send(injected);
    } catch (err) {
        console.error('Error serving index:', err);
        res.status(500).send('Internal server error');
    }
});

// ── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
    console.log(`[pay-service] listening on port ${PORT}`);
    console.log(`[pay-service] data file: ${dataFilePath()}`);
});
