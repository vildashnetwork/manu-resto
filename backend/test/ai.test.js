import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_TOOLS, resolvePeriod } from '../src/ai.js';

const NOW = Date.UTC(2026, 11, 3, 14, 15);
const DAY = 24 * 60 * 60 * 1000;

test('ManuAI periods use the business calendar in Africa/Douala', () => {
  const todayStart = Date.UTC(2026, 11, 2, 23);
  assert.deepEqual(resolvePeriod('today', NOW), { from: todayStart, to: NOW });
  assert.deepEqual(resolvePeriod('yesterday', NOW), { from: todayStart - DAY, to: todayStart - 1 });
  assert.deepEqual(resolvePeriod('7_days', NOW), { from: todayStart - (6 * DAY), to: NOW });
  assert.deepEqual(resolvePeriod('30_days', NOW), { from: todayStart - (29 * DAY), to: NOW });
  assert.deepEqual(resolvePeriod('all', NOW), { from: 0, to: NOW });
});

test('ManuAI rejects unsupported date ranges', () => {
  assert.throws(() => resolvePeriod('future', NOW), /supported date period/);
});

test('ManuAI tools provide bounded read-only business data lookups', () => {
  const functions = AI_TOOLS.map((tool) => tool.function);
  assert.ok(functions.some((tool) => tool.name === 'get_business_summary'));
  assert.ok(functions.some((tool) => tool.name === 'get_customer_history'));
  assert.ok(functions.some((tool) => tool.name === 'get_stock_movements'));
  assert.ok(functions.every((tool) => tool.parameters.additionalProperties === false));
});
