/**
 * Classification of failed database writes. Pure: no React, no Supabase import.
 *
 * supabase-js never throws on a failed request. It resolves `{ data: null, error }`, and a dead
 * network arrives as an `error` whose message is the browser's fetch failure text. Callers need to
 * tell "try again later" (network) from "sign in again" (auth) from "this write is wrong" (db), so
 * the repository classifies once here and everyone else reads `kind`.
 */

export const WRITE_ERROR_KIND = {
  NETWORK: 'network',
  AUTH: 'auth',
  DB: 'db',
};

// Phrases the browsers use for a request that never reached the server. Safari says "Load failed",
// Chrome "Failed to fetch", Firefox "NetworkError when attempting to fetch resource". Kept narrow on
// purpose: a bare "fetch" or "network" substring also matches database messages and would queue
// a write that can never succeed.
const NETWORK_MESSAGE_PARTS = [
  'load failed',
  'failed to fetch',
  'fetch failed',
  'networkerror',
  'network request failed',
  'network connection was lost',
  'internet connection appears to be offline',
];

const AUTH_CODES = new Set(['PGRST301', 'PGRST303']);

function messageOf(error) {
  return String(error?.message ?? error ?? '');
}

function statusOf(error, status) {
  if (Number.isFinite(status)) return status;
  if (Number.isFinite(error?.status)) return error.status;
  return null;
}

/**
 * True when the request never got an answer (offline, dropped connection, aborted).
 * `status` is the HTTP status of the response when the caller has it; 0 means no response.
 */
export function isNetworkError(error, status) {
  if (!error) return false;
  if (error.kind === WRITE_ERROR_KIND.NETWORK) return true;
  if (error.name === 'AbortError') return true;
  if (statusOf(error, status) === 0) return true;
  const message = messageOf(error).toLowerCase();
  return NETWORK_MESSAGE_PARTS.some((part) => message.includes(part));
}

function isAuthError(error, status) {
  if (statusOf(error, status) === 401) return true;
  if (AUTH_CODES.has(error?.code)) return true;
  const message = messageOf(error).toLowerCase();
  return message.includes('jwt expired')
    || message.includes('invalid jwt')
    || (message.includes('jwt') && message.includes('expired'));
}

/** @returns {{ kind: 'network'|'auth'|'db', code: string, status: number|null }} */
export function classifyWriteError(error, status) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const httpStatus = statusOf(error, status);
  if (error?.kind && Object.values(WRITE_ERROR_KIND).includes(error.kind)) {
    return { kind: error.kind, code, status: httpStatus };
  }
  if (isNetworkError(error, status)) return { kind: WRITE_ERROR_KIND.NETWORK, code, status: httpStatus };
  if (isAuthError(error, status)) return { kind: WRITE_ERROR_KIND.AUTH, code, status: httpStatus };
  return { kind: WRITE_ERROR_KIND.DB, code, status: httpStatus };
}

export class RepositoryWriteError extends Error {
  /**
   * @param {string} operation - repository function name, e.g. 'logSet'
   * @param {{ kind: string, code?: string, status?: number|null, message?: string, cause?: unknown }} details
   */
  constructor(operation, { kind, code = '', status = null, message = '', cause = undefined }) {
    super(message || `${operation} failed`, { cause });
    this.name = 'RepositoryWriteError';
    this.operation = operation;
    this.kind = kind;
    this.code = code;
    this.status = status;
  }
}

/** Wrap whatever a Supabase call produced (an `error` object or a thrown value) once. */
export function toWriteError(operation, error, status) {
  if (error instanceof RepositoryWriteError) return error;
  const { kind, code, status: httpStatus } = classifyWriteError(error, status);
  return new RepositoryWriteError(operation, {
    kind,
    code,
    status: httpStatus,
    message: messageOf(error),
    cause: error,
  });
}

/**
 * What to put in the error log for a failed write. `failure` may be null when a write
 * resolved empty without an error (no Supabase client).
 */
export function describeWriteFailure(operation, failure) {
  if (!failure) {
    return {
      message: `${operation} failed: unknown`,
      context: { errorKind: null, errorCode: '', errorStatus: null, errorMessage: '' },
      sessionExpired: false,
    };
  }
  const { kind, code, status } = classifyWriteError(failure);
  return {
    message: `${operation} failed: ${kind}${code ? ` ${code}` : ''}`,
    context: {
      errorKind: kind,
      errorCode: code,
      errorStatus: status,
      errorMessage: messageOf(failure),
    },
    sessionExpired: kind === WRITE_ERROR_KIND.AUTH,
  };
}
