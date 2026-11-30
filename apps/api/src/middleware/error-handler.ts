import { randomUUID } from 'node:crypto';

import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import multer from 'multer';
import { ZodError, z } from 'zod';

import { log } from '../lib/logger';

/**
 * Error thrown by route handlers to return a specific status with a client-safe message. `code` is an
 * optional stable, machine-readable string; when omitted it is derived from the status.
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
    public code?: string
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (req, _res, next) =>
  next(new HttpError(404, `Not found: ${req.method} ${req.path}`, undefined, 'NOT_FOUND'));

/**
 * Correlation id for one request: Cloud Run's trace id when present (so it lines up with the request's
 * other logs), otherwise a fresh random id. It is returned to the client AND written on the server-side
 * error log, so a reference the user quotes leads straight to the full error — without leaking any of it.
 */
export function requestId(req: Request): string {
  const trace = req.get('x-cloud-trace-context');
  const id = trace?.split('/')[0]?.trim();
  return id && /^[a-zA-Z0-9_-]+$/.test(id) ? id : randomUUID();
}

/** A stable code for a bare status, so every error response carries a `code` the client can branch on. */
function codeForStatus(status: number): string {
  const map: Record<number, string> = {
    400: 'BAD_REQUEST',
    401: 'UNAUTHENTICATED',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    409: 'CONFLICT',
    413: 'PAYLOAD_TOO_LARGE',
    429: 'RATE_LIMITED',
    503: 'UNAVAILABLE',
    504: 'TIMEOUT',
  };
  return map[status] ?? (status >= 500 ? 'INTERNAL' : 'ERROR');
}

/** The one error-body shape the whole API returns: human `error`, stable `code`, `requestId`, safe `details?`. */
function send(
  res: Response,
  status: number,
  code: string,
  error: string,
  reqId: string,
  details?: unknown
): void {
  res.status(status).json({ error, code, requestId: reqId, ...(details !== undefined ? { details } : {}) });
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const reqId = requestId(req);

  // The response already started streaming — the status can't be changed now; just record it.
  if (res.headersSent) {
    log.error('Error after the response started', { err, requestId: reqId, method: req.method, path: req.path });
    res.end();
    return;
  }

  // Invalid input: the flattened zod issues (field names + reasons) are safe to return and genuinely useful.
  if (err instanceof ZodError) {
    send(res, 400, 'VALIDATION_FAILED', 'Invalid request — see details for the fields at fault.', reqId, z.flattenError(err));
    return;
  }

  // multer's own upload limits (file too large, too many parts…). Its messages are generic and safe.
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    send(res, status, `UPLOAD_${err.code}`, err.message, reqId);
    return;
  }

  // busboy (under multer) throws a plain Error — not a MulterError — when the multipart body ends before
  // its closing boundary: a truncated upload, or the instance killed mid-request (e.g. OOM). Give it an
  // actionable 413 instead of letting it fall through to a bare 500.
  if (
    err instanceof Error &&
    /Unexpected end of (form|multipart data)|Malformed part header|Multipart: Boundary not found/i.test(err.message)
  ) {
    send(
      res,
      413,
      'UPLOAD_INCOMPLETE',
      'The upload did not finish — it was cut off before the whole file arrived. Try fewer or smaller files per request.',
      reqId
    );
    return;
  }

  // Deliberate errors thrown by handlers: their message and details are authored to be client-safe.
  if (err instanceof HttpError) {
    if (err.status >= 500)
      log.error('Handled server error', { err, requestId: reqId, method: req.method, path: req.path });
    send(res, err.status, err.code ?? codeForStatus(err.status), err.message, reqId, err.details);
    return;
  }

  // body-parser errors flagged `expose` carry a safe 4xx status + message (malformed JSON, body too large).
  const e = err as { status?: unknown; expose?: unknown; message?: unknown };
  if (typeof e.status === 'number' && e.status >= 400 && e.status < 500 && e.expose === true) {
    send(res, e.status, codeForStatus(e.status), String(e.message), reqId);
    return;
  }

  // Anything else is unexpected. Log everything (message, stack, request context) under the requestId, and
  // return nothing sensitive — a generic message plus the id the user can quote so we can find this exact error.
  log.error('Unhandled error', {
    err,
    requestId: reqId,
    method: req.method,
    path: req.path,
    user: req.get('x-user-email'),
  });
  send(
    res,
    500,
    'INTERNAL',
    'Something went wrong on our end. Please try again — if it keeps happening, quote the reference below so we can trace it.',
    reqId
  );
};
