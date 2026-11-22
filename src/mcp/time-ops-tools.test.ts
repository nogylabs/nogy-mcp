import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertBulkItemsLimit,
  assertDaysLimit,
  MAX_DAYS_PER_LOG_CALL,
  MAX_ITEMS_PER_BULK_CALL,
} from './time-ops-tools.js';

test('assertDaysLimit allows up to 31 days', () => {
  assert.doesNotThrow(() => assertDaysLimit(Array.from({ length: MAX_DAYS_PER_LOG_CALL }, () => ({}))));
});

test('assertDaysLimit rejects more than 31 days', () => {
  assert.throws(
    () => assertDaysLimit(Array.from({ length: MAX_DAYS_PER_LOG_CALL + 1 }, () => ({}))),
    /31/,
  );
});

test('assertBulkItemsLimit allows up to 50 items', () => {
  assert.doesNotThrow(() =>
    assertBulkItemsLimit(Array.from({ length: MAX_ITEMS_PER_BULK_CALL }, () => ({}))),
  );
});

test('assertBulkItemsLimit rejects more than 50 items', () => {
  assert.throws(
    () => assertBulkItemsLimit(Array.from({ length: MAX_ITEMS_PER_BULK_CALL + 1 }, () => ({}))),
    /50/,
  );
});
