import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const migration = readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8');

class Statement {
  constructor(db, sql, values = []) {
    this.db = db;
    this.sql = sql;
    this.values = values;
  }
  bind(...values) {
    return new Statement(this.db, this.sql, values);
  }
  execute() {
    const count = this.db.prepare('SELECT total_changes() AS n');
    const before = count.get().n;
    const results = this.db.prepare(this.sql).all(...this.values);
    return { success: true, results, meta: { changes: count.get().n - before } };
  }
  async first(column) {
    const row = this.execute().results[0];
    if (!row) return null;
    if (column === undefined) return row;
    if (!Object.hasOwn(row, column)) throw new Error('D1_COLUMN_NOTFOUND');
    return row[column];
  }
  async all() { return this.execute(); }
  async run() { return this.execute(); }
}

export class D1Mock {
  constructor(path = ':memory:', { migrate = true } = {}) {
    this.sqlite = new DatabaseSync(path);
    this.sqlite.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
    if (migrate) this.sqlite.exec(migration);
  }
  prepare(sql) {
    return new Statement(this.sqlite, sql);
  }
  async batch(statements) {
    // D1 executes every statement in one transaction, without yielding to another request.
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(statement => statement.execute());
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      if (this.sqlite.isTransaction) this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }
  close() { this.sqlite.close(); }
}
