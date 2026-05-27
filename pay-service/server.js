'use strict';

const express = require('express');
const fs = require('fs/promises');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3003;

const dataFilePath = () => {
    const configured = process.env.MONTHLY_STATEMENT_DATA_PATH?.trim();
    return configured
        ? path.resolve(configured)
        : path.join(__dirname, 'data', 'monthly-statement.json');
};

// ── Normalization (mirrors monthlyStatement.ts logic) ───────────────────────

const asRecord = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return value;
};

const toStr = (value, fallback) =>
    typeof value === 'string' ? value.slice(0, 500) : fallback;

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

// ── Middleware ───────────────────────────────────────────────────────────────

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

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

// ── SPA fallback ─────────────────────────────────────────────────────────────

app.get('*', (_req, res) => {
    res.set(privateHeaders);
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
    console.log(`[pay-service] listening on port ${PORT}`);
    console.log(`[pay-service] data file: ${dataFilePath()}`);
});
