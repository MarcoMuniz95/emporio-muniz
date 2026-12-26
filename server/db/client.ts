export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface DbClient {
  readonly dialect: 'sqlite' | 'd1';
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<RunResult>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
}

export function normalizeSqlParams(params: unknown[]): Array<string | number | null | Uint8Array> {
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'bigint') return Number(value);
    if (typeof value === 'string' || typeof value === 'number' || value instanceof Uint8Array) {
      return value;
    }
    return String(value);
  });
}
