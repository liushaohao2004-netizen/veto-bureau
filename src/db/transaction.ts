import type { SQLiteDatabase } from 'expo-sqlite';

// One writer per provider. A failed transaction must not poison subsequent writes.
const writers = new WeakMap<SQLiteDatabase, Promise<void>>();

export async function writeTransaction<T>(
  db: SQLiteDatabase,
  operation: (tx: SQLiteDatabase) => Promise<T>,
): Promise<T> {
  const before = writers.get(db) ?? Promise.resolve();
  let result!: T;
  const run = before.then(() => db.withExclusiveTransactionAsync(async tx => {
    // Expo uses a separate handle and has already issued BEGIN. Take the WAL
    // writer lock before reads. PRAGMA foreign_keys=ON would be ignored here.
    await tx.execAsync('PRAGMA busy_timeout=5000; UPDATE settings SET id=id WHERE 0');
    result = await operation(tx);
  }));
  writers.set(db, run.catch(() => {}));
  await run;
  return result;
}
