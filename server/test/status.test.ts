import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayStatus, isStatus, GHOST_DAYS, STATUSES } from '../src/status.ts';

const now = new Date('2026-12-31T00:00:00Z');

test('recent applied job stays applied', () => {
  assert.equal(displayStatus('applied', new Date('2026-12-15T00:00:00Z'), now), 'applied');
});

test('exactly 21 days is not ghosted yet', () => {
  assert.equal(GHOST_DAYS, 21);
  assert.equal(displayStatus('applied', new Date('2026-12-10T00:00:00Z'), now), 'applied');
});

test('more than 21 days without activity is ghosted', () => {
  assert.equal(displayStatus('applied', new Date('2026-12-09T23:59:59Z'), now), 'ghosted');
});

test('only applied jobs ghost', () => {
  assert.equal(displayStatus('interview', new Date('2026-01-01T00:00:00Z'), now), 'interview');
  assert.equal(displayStatus('saved', new Date('2026-01-01T00:00:00Z'), now), 'saved');
});

test('isStatus accepts stored statuses only', () => {
  assert.deepEqual([...STATUSES], ['saved', 'applied', 'assessment', 'interview', 'offer', 'rejected', 'withdrawn']);
  assert.equal(isStatus('ghosted'), false);
  assert.equal(isStatus('offer'), true);
  assert.equal(isStatus('saved'), true);
  assert.equal(isStatus(42), false);
});
