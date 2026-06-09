import assert from 'node:assert/strict';
import test from 'node:test';
import type { RequestInfo } from '@modelcontextprotocol/sdk/types.js';
import { resolveAuthHeader } from './resolve-auth-header.js';

function info(partial: Partial<RequestInfo>): RequestInfo {
  return {
    headers: {},
    ...partial,
  };
}

test('resolveAuthHeader returns Authorization header when present', () => {
  const auth = resolveAuthHeader(
    info({ headers: { authorization: 'Bearer ng_pat_header' } }),
  );
  assert.equal(auth, 'Bearer ng_pat_header');
});

test('resolveAuthHeader header wins over ?pat= query', () => {
  const auth = resolveAuthHeader(
    info({
      headers: { authorization: 'Bearer ng_pat_header' },
      url: new URL('http://localhost:3100/mcp?pat=ng_pat_query'),
    }),
  );
  assert.equal(auth, 'Bearer ng_pat_header');
});

test('resolveAuthHeader normalizes raw ?pat= to Bearer', () => {
  const auth = resolveAuthHeader(
    info({ url: new URL('http://localhost:3100/mcp?pat=ng_pat_query') }),
  );
  assert.equal(auth, 'Bearer ng_pat_query');
});

test('resolveAuthHeader accepts Bearer prefix in ?pat=', () => {
  const auth = resolveAuthHeader(
    info({ url: new URL('http://localhost:3100/mcp?pat=Bearer%20ng_pat_query') }),
  );
  assert.equal(auth, 'Bearer ng_pat_query');
});

test('resolveAuthHeader returns undefined when auth missing', () => {
  assert.equal(resolveAuthHeader(info({})), undefined);
  assert.equal(resolveAuthHeader(undefined), undefined);
});
