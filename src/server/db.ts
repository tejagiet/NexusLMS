import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

export interface QueryClient {
  query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
  queryAll<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<T[]>;
  queryOne<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<T | null>;
  execute(text: string, params?: unknown[]): Promise<number>;
}

function wrapClient(client: Pool | PoolClient): QueryClient {
  return {
    query: <T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) =>
      client.query<T>(text, params),
    queryAll: async <T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) =>
      (await client.query<T>(text, params)).rows,
    queryOne: async <T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<T | null> => {
      const result = await client.query<T>(text, params);
      return result.rows[0] ?? null;
    },
    execute: async (text: string, params?: unknown[]) =>
      (await client.query(text, params)).rowCount ?? 0
  };
}

function poolConfigFromUrl(rawUrl?: string) {
  if (!rawUrl) {
    return { max: 10, connectionTimeoutMillis: 30000, idleTimeoutMillis: 30000 };
  }
  let max = 10;
  let ssl: { rejectUnauthorized: boolean } | undefined;
  let cleanUrl = rawUrl;
  try {
    const parsed = new URL(rawUrl);
    const limit = parsed.searchParams.get('connection_limit');
    if (limit && Number.isFinite(Number(limit)) && Number(limit) > 0) {
      max = Number(limit);
    }
    if (parsed.hostname.endsWith('.neon.tech') || parsed.searchParams.get('sslmode') === 'require') {
      ssl = { rejectUnauthorized: false };
      parsed.searchParams.delete('sslmode');
      parsed.searchParams.delete('channel_binding');
    }
    parsed.searchParams.delete('connection_limit');
    parsed.searchParams.delete('pgbouncer');
    parsed.searchParams.delete('connect_timeout');
    cleanUrl = parsed.toString();
  } catch {}
  return {
    connectionString: cleanUrl,
    ssl,
    max,
    connectionTimeoutMillis: 30000,
    idleTimeoutMillis: 30000
  };
}

@Injectable()
export class Db implements QueryClient, OnModuleDestroy {
  readonly pool: Pool;
  private readonly runner: QueryClient;

  constructor() {
    this.pool = new Pool(poolConfigFromUrl(process.env.DATABASE_URL));
    this.runner = wrapClient(this.pool);
  }

  query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
    return this.runner.query<T>(text, params);
  }

  queryAll<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
    return this.runner.queryAll<T>(text, params);
  }

  queryOne<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
    return this.runner.queryOne<T>(text, params);
  }

  execute(text: string, params?: unknown[]) {
    return this.runner.execute(text, params);
  }

  async healthCheck() {
    await this.pool.query('SELECT 1');
  }

  async transaction<T>(fn: (tx: QueryClient) => Promise<T>, isolation?: 'READ COMMITTED' | 'SERIALIZABLE'): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query(isolation === 'SERIALIZABLE' ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN');
      const result = await fn(wrapClient(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {}
      throw error;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}

export function isPgError(error: unknown): error is Error & { code: string; constraint?: string; detail?: string } {
  return Boolean(error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string');
}
