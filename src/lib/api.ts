export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };

  if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (response.status === 204) {
    return {} as T;
  }

  const data = (await response.json().catch(() => ({}))) as { error?: unknown; details?: unknown };

  if (!response.ok) {
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : `Erro na requisição (${response.status}).`;
    throw new ApiError(response.status, msg, data?.details);
  }

  return data as T;
}
