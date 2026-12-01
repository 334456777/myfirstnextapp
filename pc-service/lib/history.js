'use strict';

// 操作记录：单个 JSON 文件（数组，旧→新），原子写（临时文件 + rename），写入串行合并。
// 内存是权威副本；每次变更都会落盘，进程退出前 flush()。
// 「清空」掉的记录并进备份文件 <file>.cleared（同样旧→新），只留最新的 archiveMax 条（默认 100）。

const fs = require('node:fs/promises');
const path = require('node:path');

/** 解析 JSON 数组；不是数组时抛错 */
function parseArray(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('不是数组');
  return data;
}

/** 原子写：先写临时文件再 rename，写到一半崩溃也不会留下半截文件 */
async function writeJson(file, data, options) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(data, null, 1)}\n`, options);
  await fs.rename(tmp, file);
}

class History {
  /**
   * @param {string} file
   * @param {{max?: number, archiveMax?: number, log?: Console}} [opts]
   */
  constructor(file, { max = 1000, archiveMax = 100, log = console } = {}) {
    this.file = file;
    this.archiveFile = `${file}.cleared`;
    this.max = max;
    this.archiveMax = archiveMax;
    this.log = log;
    this.entries = [];
    this.version = 0;
    this.saving = null;
    this.dirty = false;
    this.archiving = Promise.resolve();
  }

  async load() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    let text;
    try {
      text = await fs.readFile(this.file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return this;
      throw err;
    }
    try {
      this.entries = parseArray(text).filter((e) => e && typeof e === 'object' && typeof e.id === 'string');
    } catch (err) {
      await this.setAside(this.file, err);
    }
    // 上次进程在按键途中被杀：标记为结果未知
    for (const e of this.entries) {
      if (e.outcome === 'running') Object.assign(e, { outcome: 'error', executed: 'unknown', message: '服务在执行途中中断，结果未知' });
      if (e.watch?.status === 'watching') e.watch = { ...e.watch, status: 'interrupted', reason: '服务重启' };
    }
    return this;
  }

  get(id) {
    const e = this.entries.find((x) => x.id === id);
    return e ? structuredClone(e) : null;
  }

  /** 按 requestId 找记录（从新到旧）；用于服务重启后的幂等重放 */
  findByRequestId(requestId) {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.entries[i].requestId === requestId) return structuredClone(this.entries[i]);
    }
    return null;
  }

  /** 最新的在前 */
  list(limit = 50) {
    return structuredClone(this.entries.slice(-limit).reverse());
  }

  append(entry) {
    this.entries.push(structuredClone(entry));
    if (this.entries.length > this.max) this.entries.splice(0, this.entries.length - this.max);
    this.changed();
    return structuredClone(entry);
  }

  update(id, patch) {
    const e = this.entries.find((x) => x.id === id);
    if (!e) return null;
    Object.assign(e, structuredClone(patch));
    this.changed();
    return structuredClone(e);
  }

  /**
   * 清空记录。先同步换成空数组（之后的 append 进新数组，不会丢），再把旧记录并进备份文件，
   * 误点了可以手动恢复。返回清掉的条数。
   */
  async clear() {
    const old = this.entries;
    this.entries = [];
    this.changed();
    if (old.length > 0) await this.archive(old);
    await this.flush();
    return old.length;
  }

  /** 把记录并进 <file>.cleared，只留最新的 archiveMax 条。多次调用依次执行，不会互相覆盖 */
  archive(removed) {
    const run = async () => {
      let kept = [];
      try {
        kept = parseArray(await fs.readFile(this.archiveFile, 'utf8'));
      } catch (err) {
        if (err.code !== 'ENOENT') await this.setAside(this.archiveFile, err);
      }
      await writeJson(this.archiveFile, [...kept, ...removed].slice(-this.archiveMax), { encoding: 'utf8', mode: 0o600 });
    };
    const p = this.archiving.then(run);
    this.archiving = p.catch(() => {});
    return p;
  }

  /** 文件损坏：改名保留现场（<file>.corrupt-<时间戳>），调用方从空数据开始，不覆盖原文件 */
  async setAside(file, err) {
    const aside = `${file}.corrupt-${Date.now()}`;
    await fs.rename(file, aside);
    this.log.error(`[history] ${file} 无法解析（${err.message}），已移到 ${aside}`);
  }

  changed() {
    this.version += 1;
    this.dirty = true;
    if (!this.saving) this.saving = this.saveLoop();
  }

  async saveLoop() {
    try {
      while (this.dirty) {
        this.dirty = false;
        try {
          await writeJson(this.file, this.entries, 'utf8');
        } catch (err) {
          this.log.error('[history] 写入失败:', err);
        }
      }
    } finally {
      this.saving = null;
    }
  }

  async flush() {
    while (this.saving) await this.saving;
  }
}

module.exports = { History };
