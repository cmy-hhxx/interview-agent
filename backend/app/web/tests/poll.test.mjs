import assert from 'node:assert/strict';
import test from 'node:test';
import { POLL_TOTAL_MS, nextPollDelay, pollExpired } from '../reserve.js';

test('nextPollDelay：3s → 6s → 12s → 15s 封顶', () => {
  assert.equal(nextPollDelay(0), 3000);
  assert.equal(nextPollDelay(1), 6000);
  assert.equal(nextPollDelay(2), 12000);
  assert.equal(nextPollDelay(3), 15000);
  assert.equal(nextPollDelay(9), 15000);
  assert.equal(nextPollDelay(-1), 3000);
  assert.equal(nextPollDelay('x'), 3000);
});

test('pollExpired：到达总超时才停止轮询', () => {
  const start = 1_700_000_000_000;
  assert.equal(pollExpired(start, start), false);
  assert.equal(pollExpired(start, start + POLL_TOTAL_MS - 1), false);
  assert.equal(pollExpired(start, start + POLL_TOTAL_MS), true);
  assert.equal(pollExpired(start, start + POLL_TOTAL_MS * 2), true);
});
