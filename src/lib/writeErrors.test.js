import { describe, expect, it } from 'vitest';
import {
  RepositoryWriteError,
  classifyWriteError,
  describeWriteFailure,
  isNetworkError,
  toWriteError,
} from './writeErrors';

describe('classifyWriteError', () => {
  const abort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });

  it.each([
    ['Safari fetch failure', { message: 'TypeError: Load failed' }, undefined, 'network'],
    ['Chrome fetch failure', new TypeError('Failed to fetch'), undefined, 'network'],
    ['Firefox fetch failure', { message: 'NetworkError when attempting to fetch resource.' }, undefined, 'network'],
    ['React Native style', { message: 'Network request failed' }, undefined, 'network'],
    ['Safari dropped connection', { message: 'The network connection was lost.' }, undefined, 'network'],
    ['aborted request', abort, undefined, 'network'],
    ['no HTTP response', { message: '' }, 0, 'network'],
    ['HTTP 401', { message: 'Unauthorized' }, 401, 'auth'],
    ['PostgREST bad JWT', { message: 'JWT issued at future', code: 'PGRST303' }, undefined, 'auth'],
    ['PostgREST expired JWT', { message: 'x', code: 'PGRST301' }, undefined, 'auth'],
    ['expired JWT by message', { message: 'JWT expired' }, undefined, 'auth'],
    ['invalid JWT by message', { message: 'invalid JWT: unable to parse' }, undefined, 'auth'],
    ['token expired wording', { message: 'The JWT has expired' }, undefined, 'auth'],
    ['RLS denial', { message: 'new row violates row-level security policy', code: '42501' }, 403, 'db'],
    ['unique violation', { message: 'duplicate key value', code: '23505' }, 409, 'db'],
    // "fetch" appears in plenty of database messages; only the browser's phrases mean "offline".
    ['db error that mentions fetch', { message: 'could not fetch row: constraint', code: 'XX000' }, 500, 'db'],
    ['no information at all', null, undefined, 'db'],
  ])('%s -> %s', (_label, error, status, kind) => {
    expect(classifyWriteError(error, status).kind).toBe(kind);
  });

  it('reports the code and status it was given', () => {
    expect(classifyWriteError({ message: 'm', code: '23505' }, 409)).toEqual({ kind: 'db', code: '23505', status: 409 });
    expect(classifyWriteError({ message: 'Load failed' })).toEqual({ kind: 'network', code: '', status: null });
  });
});

describe('isNetworkError', () => {
  it('is false for no error, even with a 0 status', () => {
    expect(isNetworkError(null)).toBe(false);
    expect(isNetworkError(undefined, 0)).toBe(false);
  });

  it('recognises an already classified error', () => {
    const error = new RepositoryWriteError('logSet', { kind: 'network', message: 'x' });
    expect(isNetworkError(error)).toBe(true);
  });
});

describe('toWriteError', () => {
  it('wraps once and keeps the original as the cause', () => {
    const original = { message: 'JWT expired', code: 'PGRST301' };
    const wrapped = toWriteError('logSet', original, 401);
    expect(wrapped).toBeInstanceOf(RepositoryWriteError);
    expect(wrapped).toMatchObject({ operation: 'logSet', kind: 'auth', code: 'PGRST301', status: 401, message: 'JWT expired' });
    expect(wrapped.cause).toBe(original);
    expect(toWriteError('logSet', wrapped)).toBe(wrapped);
  });
});

describe('describeWriteFailure', () => {
  it('builds a log message and context that name the real cause', () => {
    const failure = toWriteError('logSet', { message: 'new row violates row-level security policy', code: '42501' }, 403);
    expect(describeWriteFailure('logSet', failure)).toEqual({
      message: 'logSet failed: db 42501',
      context: {
        errorKind: 'db',
        errorCode: '42501',
        errorStatus: 403,
        errorMessage: 'new row violates row-level security policy',
      },
      sessionExpired: false,
    });
  });

  it('omits the code when there is none and flags an expired session', () => {
    expect(describeWriteFailure('logSet', toWriteError('logSet', { message: 'Load failed' })).message).toBe('logSet failed: network');
    expect(describeWriteFailure('logSet', toWriteError('logSet', { message: 'JWT expired' }, 401)).sessionExpired).toBe(true);
  });

  it('says so when a write resolved empty with no error', () => {
    expect(describeWriteFailure('logSet', null).message).toBe('logSet failed: unknown');
  });
});
