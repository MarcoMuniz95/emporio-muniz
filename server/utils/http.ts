import type { Context } from 'hono';
import { z, ZodError } from 'zod';
import type { AppEnv } from '../types.js';

export class HttpError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> {
  try {
    return schema.parse(body);
  } catch (err) {
    if (err instanceof ZodError) {
      const firstMsg = err.issues[0]?.message ?? 'Dados inválidos.';
      throw new HttpError(400, firstMsg, err.issues);
    }
    throw err;
  }
}

export async function readJsonBody(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
}

export function getClientIp(c: Context<AppEnv>): string {
  const cfIp = c.req.header('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const fwd = c.req.header('x-forwarded-for');
  if (fwd && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return '127.0.0.1';
}

export function parseIdParam(raw: string | undefined): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, 'Identificador inválido.');
  }
  return id;
}

export function isSecureRequest(c: Context<AppEnv>): boolean {
  const proto = c.req.header('x-forwarded-proto');
  if (proto === 'https') return true;
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}
