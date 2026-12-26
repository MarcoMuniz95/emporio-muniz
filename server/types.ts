import type { D1Database } from '@cloudflare/workers-types';
import type { AuthUser } from '../shared/types.js';
import type { DbClient } from './db/client.js';

export interface WorkerBindings {
  DB: D1Database;
}

export interface AppVariables {
  db: DbClient;
  user?: AuthUser;
  sessionTokenHash?: string;
}

export type AppEnv = {
  Bindings: WorkerBindings;
  Variables: AppVariables;
};
