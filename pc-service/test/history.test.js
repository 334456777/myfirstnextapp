'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { History } = require('../lib/history');
const { silentLog } = require('./helpers');

function tmpFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-service-history-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'history.json');
}
const entry = (id) => ({ id, outcome: 'ok' });
const ids = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).map((e) => e.id);

test('清空：清掉的记录并进同一个备份文件（旧→新），只留最新的 archiveMax 条', async (t) => {
  const file = tmpFile(t);
  const h = await new History(file, { archiveMax: 3, log: silentLog }).load();
  h.append(entry('a'));
  h.append(entry('b'));
  assert.equal(await h.clear(), 2);
  h.append(entry('c'));
  h.append(entry('d'));
  assert.equal(await h.clear(), 2);
  assert.deepEqual(ids(`${file}.cleared`), ['b', 'c', 'd']);
  assert.deepEqual(ids(file), []);

  assert.equal(await h.clear(), 0);
  assert.deepEqual(ids(`${file}.cleared`), ['b', 'c', 'd'], '没有记录时不动备份');
  assert.equal(fs.statSync(`${file}.cleared`).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['history.json', 'history.json.cleared']);
});

test('备份默认只留最新的 100 条', async (t) => {
  const file = tmpFile(t);
  const h = await new History(file, { log: silentLog }).load();
  for (let i = 0; i < 105; i++) h.append(entry(`e${i}`));
  await h.clear();
  const kept = ids(`${file}.cleared`);
  assert.equal(kept.length, 100);
  assert.equal(kept[0], 'e5');
  assert.equal(kept[99], 'e104');
});

test('两次清空同时进行：依次并进备份，不会互相覆盖', async (t) => {
  const file = tmpFile(t);
  const h = await new History(file, { log: silentLog }).load();
  h.append(entry('a'));
  const first = h.clear();
  h.append(entry('b'));
  const second = h.clear();
  assert.deepEqual(await Promise.all([first, second]), [1, 1]);
  assert.deepEqual(ids(`${file}.cleared`), ['a', 'b']);
});

test('备份文件损坏：改名保留，从新的备份开始', async (t) => {
  const file = tmpFile(t);
  fs.writeFileSync(`${file}.cleared`, 'not json');
  const h = await new History(file, { log: silentLog }).load();
  h.append(entry('a'));
  await h.clear();
  assert.deepEqual(ids(`${file}.cleared`), ['a']);
  const aside = fs.readdirSync(path.dirname(file)).filter((f) => f.startsWith('history.json.cleared.corrupt-'));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(path.dirname(file), aside[0]), 'utf8'), 'not json');
});
