export class LocalHttpError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'LocalHttpError';
  }
}

export const badRequest = (message: string, extra: Record<string, unknown> = {}) =>
  new LocalHttpError(400, message, { error: message, code: 'VALIDATION_FAILED', ...extra });

export const conflict = (message: string, extra: Record<string, unknown> = {}) =>
  new LocalHttpError(409, message, { error: message, ...extra });

export const notFound = (message: string) => new LocalHttpError(404, message, { error: message });
