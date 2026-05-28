'use strict';

const { test, expect } = require('@playwright/test');
const fs = require('fs/promises');
const path = require('node:path');
const { DATA_PATH, SEED } = require('./config');

// Mirror the app's currency rendering so assertions track the same formula.
const yen = (n) => '¥' + Math.trunc(n).toLocaleString('en-US');
const SEED_TOTAL = SEED.transactions.reduce((sum, t) => sum + t.amount, 0); // 54,500

async function seedData() {
  await fs.mkdir(path.dirname(DATA_PATH), { recursive: true });
  await fs.writeFile(DATA_PATH, JSON.stringify(SEED, null, 2), 'utf-8');
}

// Read the injected month length so daily-allowance assertions hold all year.
const monthDays = (page) =>
  page.locator('#days-count').textContent().then(Number);

test.beforeEach(async ({ page }) => {
  await seedData();
  await page.goto('/');
});

test.describe('initial render', () => {
  test('shows the server-injected statement with no API round-trip', async ({ page }) => {
    const apiCalls = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/monthly-statement')) apiCalls.push(`${req.method()} ${req.url()}`);
    });
    await page.reload(); // capture a full load with the listener attached

    await expect(page.locator('#inp-account')).toHaveValue('TEST ACCOUNT');
    await expect(page.locator('#inp-balance')).toHaveValue('100000');
    await expect(page.locator('.row-group')).toHaveCount(3);
    await expect(page.locator('#el-total')).toHaveText(yen(SEED_TOTAL));

    // Period labels are injected server-side.
    await expect(page.locator('#period-start')).not.toBeEmpty();
    await expect(page.locator('#month-name')).not.toBeEmpty();

    const days = await monthDays(page);
    await expect(page.locator('#el-daily')).toHaveText(yen((SEED.meta.beginningBalance - SEED_TOTAL) / days));

    expect(apiCalls, 'first paint must not fetch the API').toEqual([]);
  });

  test('starts in EDITING mode with editable inputs', async ({ page }) => {
    await expect(page.locator('#mode-text')).toHaveText('EDITING');
    await expect(page.locator('#inp-account')).toBeEditable();
  });
});

test.describe('editing', () => {
  test('changing an amount updates total and daily live', async ({ page }) => {
    const days = await monthDays(page);
    await page.locator('.row-group[data-id="1"] [data-field="amount"]').fill('60000');

    const newTotal = 60000 + 3000 + 1500; // 64,500
    await expect(page.locator('#el-total')).toHaveText(yen(newTotal));
    await expect(page.locator('#el-daily')).toHaveText(yen((SEED.meta.beginningBalance - newTotal) / days));
  });

  test('adding a row appends a focused empty row without changing the total', async ({ page }) => {
    await page.locator('#btn-add').click();

    await expect(page.locator('.row-group')).toHaveCount(4);
    const lastDesc = page.locator('.row-group').last().locator('[data-field="desc"]');
    await expect(lastDesc).toBeFocused();
    await expect(lastDesc).toHaveValue('');
    await expect(page.locator('#el-total')).toHaveText(yen(SEED_TOTAL)); // new amount is 0
  });

  test('deleting a row removes it and updates the total', async ({ page }) => {
    const phoneRow = page.locator('.row-group[data-id="2"]'); // Phone, 3000
    await phoneRow.hover(); // reveals the delete button
    await phoneRow.locator('[data-action="delete"]').click();

    await expect(page.locator('.row-group')).toHaveCount(2);
    await expect(page.locator('#el-total')).toHaveText(yen(SEED_TOTAL - 3000));
  });

  test('flags an amount that contains invalid characters', async ({ page }) => {
    const amount = page.locator('.row-group[data-id="3"] [data-field="amount"]'); // Streaming, 1500
    await amount.fill('12a3');

    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    // Total uses the cleaned numeric value (123) for that row.
    await expect(page.locator('#el-total')).toHaveText(yen(50000 + 3000 + 123));
  });

  test('reorders rows with the keyboard (Down arrow on the drag handle)', async ({ page }) => {
    const ids = () => page.locator('.row-group').evaluateAll((rows) => rows.map((r) => r.dataset.id));
    expect(await ids()).toEqual(['1', '2', '3']);

    const firstRow = page.locator('.row-group').first();
    await firstRow.hover(); // reveal the drag handle
    await firstRow.locator('.drag-handle').click(); // focus it
    await page.keyboard.press('ArrowDown');

    expect(await ids()).toEqual(['2', '1', '3']);
  });
});

test.describe('save & persistence', () => {
  test('saving switches to read-only and persists across a reload', async ({ page }) => {
    await page.locator('#inp-balance').fill('123456');
    await page.locator('#btn-mode').click(); // EDITING → save

    await expect(page.locator('#mode-text')).toHaveText('READ ONLY');
    await expect(page.locator('#el-status')).toContainText('Saved');
    await expect(page.locator('#inp-balance')).not.toBeEditable();

    await page.reload();
    await expect(page.locator('#inp-balance')).toHaveValue('123456');
  });

  test('toggling back from read-only re-enables editing', async ({ page }) => {
    await page.locator('#btn-mode').click(); // save → read only
    await expect(page.locator('#mode-text')).toHaveText('READ ONLY');

    await page.locator('#btn-mode').click(); // back to editing
    await expect(page.locator('#mode-text')).toHaveText('EDITING');
    await expect(page.locator('#inp-account')).toBeEditable();
  });

  test('a save with invalid input is gated by a confirm dialog', async ({ page }) => {
    const amount = page.locator('.row-group[data-id="1"] [data-field="amount"]');
    await amount.fill('99x');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');

    page.once('dialog', (dialog) => {
      expect(dialog.type()).toBe('confirm');
      dialog.dismiss(); // cancel → save must abort
    });
    await page.locator('#btn-mode').click();

    await expect(page.locator('#mode-text')).toHaveText('EDITING');
    await expect(page.locator('#el-status')).not.toContainText('Saved');
  });
});
