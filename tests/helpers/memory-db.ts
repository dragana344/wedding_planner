/**
 * An in-memory stand-in for the service-role Supabase client, for unit tests
 * that need rows to be read, changed and read again (a send that is cut off
 * and repeated, a list longer than one page). It knows only the calls those
 * tests' code makes; joined tables are given as nested values on the row.
 *
 * Like the real API it returns at most 1000 rows per request.
 */
export type Row = Record<string, unknown>;

export const API_MAX_ROWS = 1000;

type Answer = { data: unknown; error: { message: string } | null; count?: number };

const compare = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);

export function memoryDb(tables: Record<string, Row[]>, rpc: Record<string, (args: Row) => unknown> = {}) {
  /** Set to make every UPDATE of that table fail, as when the database drops out half way. */
  const failUpdatesOf = new Set<string>();

  function query(table: string) {
    const tests: ((row: Row) => boolean)[] = [];
    let changes: Row | null = null;
    let returning = true;
    let order: { column: string; sign: 1 | -1 }[] = [];
    let range: [number, number] = [0, API_MAX_ROWS - 1];

    function answer(): Answer {
      const rows = (tables[table] ?? []).filter((row) => tests.every((t) => t(row)));
      if (changes) {
        if (failUpdatesOf.has(table)) return { data: null, error: { message: "connection lost" } };
        rows.forEach((row) => Object.assign(row, changes));
        return { data: returning ? rows.map((r) => ({ ...r })) : null, error: null };
      }
      const sorted = [...rows].sort((a, b) => order.map(({ column, sign }) => sign * compare(a[column], b[column])).find((n) => n !== 0) ?? 0);
      const [from, to] = range;
      return { data: sorted.slice(from, Math.min(to, from + API_MAX_ROWS - 1) + 1).map((r) => ({ ...r })), error: null, count: sorted.length };
    }

    const q = {
      select: () => ((returning = true), q),
      update: (values: Row) => ((changes = values), (returning = false), q),
      eq: (column: string, value: unknown) => (tests.push((r) => r[column] === value), q),
      in: (column: string, values: unknown[]) => (tests.push((r) => values.includes(r[column])), q),
      /** Only as `.not(column, "is", null)`. */
      not: (column: string) => (tests.push((r) => r[column] !== null && r[column] !== undefined), q),
      or: () => q,
      is: (column: string, value: null) => (tests.push((r) => (r[column] ?? null) === value), q),
      lt: (column: string, value: string) => (tests.push((r) => String(r[column]) < value), q),
      order: (column: string, { ascending = true }: { ascending?: boolean } = {}) => ((order = [...order, { column, sign: ascending ? 1 : -1 }]), q),
      range: (from: number, to: number) => ((range = [from, to]), q),
      single: async () => one(answer(), true),
      maybeSingle: async () => one(answer(), false),
      then: (done: (value: Answer) => unknown, fail?: (reason: unknown) => unknown) => Promise.resolve().then(answer).then(done, fail),
    };
    return q;
  }

  function one({ data, error }: Answer, required: boolean): Answer {
    if (error) return { data: null, error };
    const row = (data as Row[])[0] ?? null;
    return row || !required ? { data: row, error: null } : { data: null, error: { message: "no rows" } };
  }

  return {
    tables,
    failUpdatesOf,
    client: {
      from: query,
      rpc: (name: string, args: Row) => {
        const result = Promise.resolve().then((): Answer => {
          if (!rpc[name]) throw new Error(`memoryDb: no rpc "${name}"`);
          return { data: rpc[name](args), error: null };
        });
        return Object.assign(result, { abortSignal: () => result });
      },
    },
  };
}
