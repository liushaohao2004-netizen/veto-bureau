import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../src/db/migrations.ts';

export async function connect(t) {
  const native = new DatabaseSync(':memory:');
  t.after(() => native.close());
  const sql = {
    execAsync: async source => native.exec(source),
    getFirstAsync: async (source, ...params) => native.prepare(source).get(...params) ?? null,
    getAllAsync: async (source, ...params) => native.prepare(source).all(...params),
    runAsync: async (source, ...params) => native.prepare(source).run(...params),
  };
  await migrate(sql);
  const db = {
    ...sql,
    // Expo creates a fresh connection without the caller's PRAGMAs before BEGIN.
    withExclusiveTransactionAsync: async task => {
      native.exec('PRAGMA foreign_keys=OFF; BEGIN');
      try {
        await task(sql);
        native.exec('COMMIT');
      } catch (e) {
        native.exec('ROLLBACK');
        throw e;
      } finally {
        native.exec('PRAGMA foreign_keys=ON');
      }
    },
  };
  return db;
}
