/** People allowed into the panel, their roles, and the record of what they did. */

export type Role = 'viewer' | 'operator' | 'owner';
export const ROLES: Role[] = ['viewer', 'operator', 'owner'];

export function atLeast(role: Role, needed: Role): boolean {
  return ROLES.indexOf(role) >= ROLES.indexOf(needed);
}

export interface Person {
  id: string;
  role: Role;
  added_by: string;
  added_at: number;
}

export interface AuditEntry {
  id?: number;
  at: number;
  actor: string;
  action: string;
  target: string;
  ok: boolean;
  detail: string;
}

/** Implemented by the AdminStore Durable Object (SQLite) and, in tests, by MemoryStore. */
export interface Store {
  listPeople(): Promise<Person[]>;
  getPerson(id: string): Promise<Person | null>;
  upsertPerson(id: string, role: Role, addedBy: string): Promise<Person>;
  removePerson(id: string): Promise<boolean>;
  addAudit(entry: AuditEntry): Promise<void>;
  listAudit(limit: number): Promise<AuditEntry[]>;
}

export class MemoryStore implements Store {
  people = new Map<string, Person>();
  audit: AuditEntry[] = [];

  async listPeople() {
    return [...this.people.values()].sort((a, b) => a.id.localeCompare(b.id));
  }
  async getPerson(id: string) {
    return this.people.get(id) ?? null;
  }
  async upsertPerson(id: string, role: Role, addedBy: string) {
    const existing = this.people.get(id);
    const person = { id, role, added_by: existing?.added_by ?? addedBy, added_at: existing?.added_at ?? Date.now() };
    this.people.set(id, person);
    return person;
  }
  async removePerson(id: string) {
    return this.people.delete(id);
  }
  async addAudit(entry: AuditEntry) {
    this.audit.push({ ...entry, id: this.audit.length + 1 });
  }
  async listAudit(limit: number) {
    return [...this.audit].reverse().slice(0, limit);
  }
}
