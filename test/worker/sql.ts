import { DatabaseSync } from "node:sqlite";

/** Imita o `SqlStorage` do Durable Object com o SQLite do Node, para testar as classes do Worker. */
export function memorySql(): SqlStorage {
  const db = new DatabaseSync(":memory:");
  const exec = (query: string, ...args: unknown[]) => {
    const many = query.split(";").filter((q) => q.trim()).length > 1;
    if (many && !args.length) {
      db.exec(query);
      return cursor([], 0);
    }
    const stmt = db.prepare(query);
    const values = args.map((a) => (a instanceof ArrayBuffer ? new Uint8Array(a) : a)) as never[];
    if (/^\s*(SELECT|WITH|PRAGMA)/i.test(query) || /RETURNING/i.test(query)) {
      const rows = stmt.all(...values).map(fix);
      return cursor(rows, /RETURNING/i.test(query) ? rows.length : 0);
    }
    return cursor([], Number(stmt.run(...values).changes));
  };
  return { exec } as unknown as SqlStorage;
}

/** O Node devolve BLOB como Uint8Array; o Durable Object, como ArrayBuffer. */
function fix(row: Record<string, unknown>) {
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Uint8Array) row[k] = v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
  }
  return row;
}

function cursor(rows: Record<string, unknown>[], written: number) {
  return {
    toArray: () => rows,
    one: () => {
      if (rows.length !== 1) throw new Error(`esperava 1 linha, veio ${rows.length}`);
      return rows[0];
    },
    rowsWritten: written,
    [Symbol.iterator]: () => rows[Symbol.iterator](),
  };
}
