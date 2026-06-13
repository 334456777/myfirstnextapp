import { useState, useSyncExternalStore } from 'react';

// 一个按固定间隔刷新的「当前时间」外部存储。
// 用 useSyncExternalStore 而非 effect+setState：
//  - getServerSnapshot 返回 null → SSR 与客户端首帧一致，无水合告警
//  - getSnapshot 返回缓存值（仅在 tick 时更新）→ 不会触发无限渲染
function createNowStore(intervalMs: number) {
  let snapshot: number | null = null;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;

  return {
    subscribe(cb: () => void) {
      listeners.add(cb);
      if (timer === null) {
        snapshot = Date.now();
        timer = setInterval(() => {
          snapshot = Date.now();
          listeners.forEach((l) => l());
        }, intervalMs);
      }
      // 立即通知一次，让首帧的 null 尽快切换为真实时间
      cb();
      return () => {
        listeners.delete(cb);
        if (listeners.size === 0 && timer !== null) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => null as number | null,
  };
}

/**
 * 客户端时钟 hook。返回 null 表示尚未挂载（首屏占位），随后按 intervalMs 刷新。
 */
export function useNow(intervalMs: number): Date | null {
  const [store] = useState(() => createNowStore(intervalMs));
  const ms = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  return ms === null ? null : new Date(ms);
}
