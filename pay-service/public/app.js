'use strict';

// ── SVG icons ──────────────────────────────────────────────────────────

const ICON_EDIT = '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
const ICON_EYE  = '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_TRASH = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>';

// ── State ──────────────────────────────────────────────────────────────

let statement = null;
let isEditing = true;
let saveState = 'idle';
let errorMessage = '';

const month = (() => {
  const now   = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last  = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const fmt   = (d) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return {
    periodStart: fmt(first),
    periodEnd:   fmt(last),
    days:        last.getDate(),
    name:        first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
  };
})();

// ── DOM helper ─────────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);

// ── Pure helpers ───────────────────────────────────────────────────────

const safeNum = (v) => Number(v) || 0;
const safeInt = (v) => Math.trunc(safeNum(v));
const currency = (v) => '¥' + safeInt(v).toLocaleString('en-US');
const cleanDecimalInput = (value) => value.replace(/[^\d.]/g, '');
const markDirty = () => { saveState = 'idle'; };

const flagInvalidDecimal = (el, raw, clean) => {
  if (raw !== clean) {
    el.setAttribute('aria-invalid', 'true');
    el.title = 'Only digits and a decimal point are allowed';
  } else {
    el.removeAttribute('aria-invalid');
    el.removeAttribute('title');
  }
};

// ── Derived values ─────────────────────────────────────────────────────

const total        = () => (statement?.transactions ?? []).reduce((s, t) => s + safeNum(t.amount), 0);
const netAvailable = () => safeNum(statement?.meta?.beginningBalance) - total();
const dailyAllow   = () => month.days > 0 ? netAvailable() / month.days : 0;
const nextId       = () => Math.max(0, ...(statement?.transactions ?? []).map(t => t.id)) + 1;

const amountInputWidth = () => {
  const txs = statement?.transactions ?? [];
  if (!txs.length) return '5ch';
  return `${Math.max(...txs.map(t => String(t.amount ?? '').length), 4) + 1}ch`;
};

const mathLine = (balance, ttl, net, days) =>
  `(${currency(balance)} − ${currency(ttl)}) ÷ ${days} = ${currency(net)} ÷ ${days}`;

// ── Populate form with data ────────────────────────────────────────────

function populateForm() {
  const meta = statement?.meta ?? { accountNumber: '000000000000', beginningBalance: 0 };

  $('period-start').textContent = month.periodStart;
  $('period-end').textContent   = month.periodEnd;
  $('days-count').textContent   = month.days;
  $('month-name').textContent   = month.name.toUpperCase();

  const acctInput = $('inp-account');
  acctInput.value = meta.accountNumber;
  acctInput.style.width = `${Math.max(String(meta.accountNumber).length + 2, 3)}ch`;

  const balInput = $('inp-balance');
  balInput.value = meta.beginningBalance;
  balInput.style.width = `${Math.max(String(meta.beginningBalance).length, 1)}ch`;

  renderTbody();
  updateDerived();
}

// ── Render tbody rows ──────────────────────────────────────────────────

function createRowEl(t, iw) {
  const tr = document.createElement('tr');
  tr.className = 'row-group';

  // Description
  const td1 = document.createElement('td');
  const inp1 = document.createElement('input');
  inp1.className = 'cell-input';
  inp1.value = t.desc;
  inp1.style.width = '100%';
  inp1.setAttribute('aria-label', 'Expense description');
  inp1.dataset.id = t.id;
  inp1.dataset.field = 'desc';
  if (!isEditing) inp1.readOnly = true;
  td1.appendChild(inp1);

  // Amount
  const td2 = document.createElement('td');
  td2.className = 'amount-cell tabular';

  const yen = document.createElement('span');
  yen.textContent = '¥';
  td2.appendChild(yen);

  const inp2 = document.createElement('input');
  inp2.className = 'cell-input tabular';
  inp2.inputMode = 'decimal';
  inp2.setAttribute('aria-label', 'Expense amount in yen');
  inp2.value = t.amount;
  inp2.dataset.id = t.id;
  inp2.dataset.field = 'amount';
  inp2.style.cssText = `width:${iw};text-align:right;display:inline-block`;
  if (!isEditing) inp2.readOnly = true;
  td2.appendChild(inp2);

  // Delete
  const td3 = document.createElement('td');
  td3.className = 'delete-cell edit-only no-print';
  td3.style.width = '28px';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'delete-button';
  btn.dataset.del = t.id;
  btn.setAttribute('aria-label', 'Delete row');
  btn.title = 'Delete row';
  btn.innerHTML = ICON_TRASH;
  td3.appendChild(btn);

  tr.append(td1, td2, td3);
  return tr;
}

function renderTbody() {
  const tbody = $('tbody');
  tbody.textContent = '';

  const txs = statement?.transactions ?? [];
  const iw = amountInputWidth();

  for (const t of txs) {
    tbody.appendChild(createRowEl(t, iw));
  }
}

// ── Update derived numbers ─────────────────────────────────────────────

function updateDerived() {
  const ttl   = total();
  const net   = netAvailable();
  const daily = dailyAllow();
  const bal   = statement?.meta?.beginningBalance ?? 0;

  const elTotal = $('el-total');
  const elDaily = $('el-daily');
  const elMath  = $('el-math');
  if (elTotal) elTotal.textContent = currency(ttl);
  if (elDaily) elDaily.textContent = currency(daily);
  if (elMath)  elMath.textContent  = mathLine(bal, ttl, net, month.days);
}

// ── Mode & status UI ───────────────────────────────────────────────────

function updateModeButton() {
  const btn  = $('btn-mode');
  const icon = $('mode-icon');
  const text = $('mode-text');
  const root = $('app-root');

  icon.innerHTML = isEditing ? ICON_EDIT : ICON_EYE;
  text.textContent = saveState === 'saving' ? 'SAVING' : isEditing ? 'EDITING' : 'READ ONLY';
  btn.className = `mode-button no-print ${isEditing ? 'editing-button' : 'read-only-button'}`;
  btn.disabled = saveState === 'saving';

  root.classList.toggle('is-readonly', !isEditing);
}

function updateStatus() {
  const el = $('el-status');
  if (!el) return;

  let text = '';
  if (saveState === 'saving')                         text = 'Saving…';
  else if (saveState === 'saved' && statement?.updatedAt) text = `Saved ${new Date(statement.updatedAt).toLocaleString()}`;
  else if (saveState === 'error')                     text = errorMessage;

  el.textContent = text;
  el.className = `status${saveState === 'error' ? ' is-error' : ''}`;
  el.setAttribute('role', saveState === 'error' ? 'alert' : 'status');
  el.setAttribute('aria-live', saveState === 'error' ? 'assertive' : 'polite');
}

// ── Actions ────────────────────────────────────────────────────────────

function addRow() {
  if (!statement) return;
  statement.transactions.push({ id: nextId(), desc: '', amount: 0 });
  markDirty();
  renderTbody();
  const inputs = document.querySelectorAll('[data-field="desc"]');
  if (inputs.length) inputs[inputs.length - 1].focus();
}

function deleteRow(id) {
  if (!statement) return;
  statement.transactions = statement.transactions.filter(t => t.id !== id);
  markDirty();
  renderTbody();
  updateDerived();
}

async function toggleMode() {
  if (saveState === 'saving') return;

  if (isEditing) {
    await saveStatement();
  } else {
    markDirty();
    isEditing = true;
    document.querySelectorAll('#app-root input').forEach(inp => inp.readOnly = false);
    updateModeButton();
    updateStatus();
  }
}

// ── API ────────────────────────────────────────────────────────────────

async function parseStatementResponse(res, action) {
  if (!res.ok) throw new Error(`${action} failed with status ${res.status}`);
  let body;
  try { body = await res.json(); } catch { throw new Error(`${action} failed: invalid JSON response`); }
  if (!body || typeof body !== 'object' || !body.meta || !Array.isArray(body.transactions)) {
    throw new Error(`${action} failed: malformed statement response`);
  }
  return body;
}

async function saveStatement() {
  saveState = 'saving';
  updateModeButton();
  updateStatus();

  const payload = {
    meta: {
      accountNumber:    statement.meta.accountNumber,
      beginningBalance: safeNum(statement.meta.beginningBalance),
    },
    transactions: statement.transactions.map(t => ({
      id: t.id, desc: t.desc, amount: safeNum(t.amount),
    })),
  };

  try {
    const res = await fetch('/api/monthly-statement', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    statement = await parseStatementResponse(res, 'Save');
    saveState = 'saved';
    isEditing = false;
    document.querySelectorAll('#app-root input').forEach(inp => inp.readOnly = true);
    updateModeButton();
    updateStatus();
  } catch (err) {
    saveState = 'error';
    errorMessage = err instanceof Error ? err.message : 'Save failed';
    updateModeButton();
    updateStatus();
  }
}

// ── Attach listeners (once) ────────────────────────────────────────────

function attachListeners() {
  $('btn-mode').addEventListener('click', toggleMode);
  $('btn-add').addEventListener('click', addRow);

  $('inp-account').addEventListener('input', (e) => {
    if (!statement) return;
    statement.meta.accountNumber = e.target.value;
    markDirty();
    e.target.style.width = `${Math.max(e.target.value.length + 2, 3)}ch`;
  });

  $('inp-balance').addEventListener('input', (e) => {
    if (!statement) return;
    const raw   = e.target.value;
    const clean = cleanDecimalInput(raw);
    flagInvalidDecimal(e.target, raw, clean);
    statement.meta.beginningBalance = clean === '' ? 0 : Number(clean);
    markDirty();
    e.target.style.width = `${Math.max((clean || '0').length, 1)}ch`;
    updateDerived();
  });

  // Event delegation for transaction rows
  $('tbody').addEventListener('input', (e) => {
    const el    = e.target;
    const id    = Number(el.dataset.id);
    const field = el.dataset.field;
    if (!id || !field || !statement) return;

    const tx = statement.transactions.find(t => t.id === id);
    if (!tx) return;

    markDirty();
    if (field === 'desc') {
      tx.desc = el.value;
    } else if (field === 'amount') {
      const raw   = el.value;
      const clean = cleanDecimalInput(raw);
      flagInvalidDecimal(el, raw, clean);
      tx.amount = clean === '' ? '' : Number(clean);
      updateDerived();
    }
  });

  $('tbody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del]');
    if (!btn || !statement) return;
    deleteRow(Number(btn.dataset.del));
  });
}

// ── Init ───────────────────────────────────────────────────────────────

async function init() {
  // Server injects initial data into the page — no API round-trip on first paint.
  if (window.__INITIAL_DATA__) {
    statement = window.__INITIAL_DATA__;
  } else {
    try {
      const res = await fetch('/api/monthly-statement');
      statement = await parseStatementResponse(res, 'Load');
    } catch (err) {
      console.error('Failed to load statement:', err);
      statement = {
        meta: { accountNumber: '000000000000', beginningBalance: 0 },
        transactions: [],
      };
    }
  }

  attachListeners();
  populateForm();
  updateModeButton();
  updateStatus();
}

init();
