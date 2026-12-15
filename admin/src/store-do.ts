/** The panel's own data in a SQLite-backed Durable Object (free plan): people and the activity record. */
import { DurableObject } from 'cloudflare:workers';

import type { AuditEntry, Person, Role, Store } from './store.ts';

export class AdminStore extends DurableObject implements Store {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS people (
        id TEXT PRIMARY KEY, role TEXT NOT NULL, added_by TEXT NOT NULL, added_at INTEGER NOT NULL)`);
      this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
        target TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT NOT NULL)`);
    });
  }

  async listPeople(): Promise<Person[]> {
    return this.ctx.storage.sql.exec('SELECT id, role, added_by, added_at FROM people ORDER BY id').toArray() as unknown as Person[];
  }

  async getPerson(id: string): Promise<Person | null> {
    const rows = this.ctx.storage.sql.exec('SELECT id, role, added_by, added_at FROM people WHERE id = ?', id).toArray();
    return (rows[0] as unknown as Person) ?? null;
  }

  async upsertPerson(id: string, role: Role, addedBy: string): Promise<Person> {
    this.ctx.storage.sql.exec(
      `INSERT INTO people (id, role, added_by, added_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET role = excluded.role`,
      id, role, addedBy, Date.now(),
    );
    return (await this.getPerson(id))!;
  }

  async removePerson(id: string): Promise<boolean> {
    return this.ctx.storage.sql.exec('DELETE FROM people WHERE id = ?', id).rowsWritten > 0;
  }

  async addAudit(e: AuditEntry): Promise<void> {
    this.ctx.storage.sql.exec(
      'INSERT INTO audit (at, actor, action, target, ok, detail) VALUES (?, ?, ?, ?, ?, ?)',
      e.at, e.actor, e.action, e.target, e.ok ? 1 : 0, e.detail,
    );
    // Keep the record bounded: the newest 10,000 entries.
    this.ctx.storage.sql.exec('DELETE FROM audit WHERE id <= (SELECT MAX(id) - 10000 FROM audit)');
  }

  async listAudit(limit: number): Promise<AuditEntry[]> {
    const rows = this.ctx.storage.sql
      .exec('SELECT id, at, actor, action, target, ok, detail FROM audit ORDER BY id DESC LIMIT ?', limit)
      .toArray() as unknown as (AuditEntry & { ok: number })[];
    return rows.map((r) => ({ ...r, ok: !!r.ok }));
  }
}
