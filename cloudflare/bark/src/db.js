// 与 bark-server 的 database 包行为一致
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"; // shortuuid 默认字母表

export function newKey() {
  let n = BigInt("0x" + crypto.randomUUID().replaceAll("-", ""));
  let out = "";
  for (let i = 0; i < 22; i++) {
    out += ALPHABET[Number(n % 57n)];
    n /= 57n;
  }
  return out;
}

export async function deviceByKey(db, key) {
  const row = await db.prepare("SELECT token, type FROM device WHERE key = ?1").bind(key).first();
  if (!row) throw new Error(`failed to get [${key}] device token from database`);
  if (!row.token) throw new Error("device token invalid");
  return row;
}

export async function saveDevice(db, key, token, type) {
  const exists = key && (await db.prepare("SELECT 1 FROM device WHERE key = ?1").bind(key).first());
  const finalKey = exists ? key : newKey(); // 不认识的 key 当作新设备，和原版一样
  await db
    .prepare(
      "INSERT INTO device (key, token, type, updated_at) VALUES (?1, ?2, ?3, ?4) " +
        "ON CONFLICT(key) DO UPDATE SET token = excluded.token, type = excluded.type, updated_at = excluded.updated_at",
    )
    .bind(finalKey, token, type || "ios", Math.floor(Date.now() / 1000))
    .run();
  return finalKey;
}

export async function countDevices(db) {
  return (await db.prepare("SELECT COUNT(*) AS n FROM device").first()).n;
}
