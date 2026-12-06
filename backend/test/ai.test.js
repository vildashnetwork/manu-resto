import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_TOOLS, buildBusinessTrend, resolvePeriod, askManuAI } from '../src/ai.js';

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
  assert.ok(functions.some((tool) => tool.name === 'get_business_trend'));
  assert.ok(functions.every((tool) => tool.parameters.additionalProperties === false));
});

test('ManuAI chart data groups sales, cash, and expenses by local business day', () => {
  const todayStart = Date.UTC(2026, 11, 2, 23);
  const trend = buildBusinessTrend({
    period: '7_days',
    now: NOW,
    sales: [
      { created_at: todayStart + 1000, total: 2500, status: 'completed' },
      { created_at: todayStart + 2000, total: 900, status: 'cancelled' },
    ],
    payments: [
      { created_at: todayStart + 3000, amount: 1250, method: 'Cash', status: 'ok' },
      { created_at: todayStart + 4000, amount: 500, method: 'MTN MoMo', status: 'ok' },
    ],
    expenses: [{ created_at: todayStart + 5000, amount: 700 }],
  });

  assert.equal(trend.points.length, 7);
  assert.deepEqual(trend.points[6], {
    date: todayStart,
    label: 'Dec 3',
    sales: 2500,
    cashCollected: 1250,
    expenses: 700,
  });
});

test('ManuAI explains invalid OpenRouter model configuration without hiding the failure', async () => {
  const previous = {
    fetch: globalThis.fetch,
    apiKey: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL,
  };
  process.env.OPENROUTER_API_KEY = 'test-key';
  process.env.OPENROUTER_MODEL = 'not-a-real-model';
  globalThis.fetch = async () => new Response('', { status: 404 });

  try {
    await assert.rejects(askManuAI([]), /Check OPENROUTER_MODEL/);
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.apiKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous.apiKey;
    if (previous.model === undefined) delete process.env.OPENROUTER_MODEL;
    else process.env.OPENROUTER_MODEL = previous.model;
  }
});
