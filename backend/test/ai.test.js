import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_TOOLS, buildBusinessTrend, getAIProviders, resolvePeriod, askManuAI } from '../src/ai.js';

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

test('ManuAI lists only provider configuration status and routes calls to each configured provider', async () => {
  const previous = {
    fetch: globalThis.fetch,
    env: Object.fromEntries([
      'OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'OPENROUTER_SITE_URL',
      'GROQ_API_KEY', 'GROQ_MODEL',
      'GOOGLE_AI_API_KEY', 'GOOGLE_AI_MODEL',
    ].map((key) => [key, process.env[key]])),
  };
  const expected = [
    { id: 'openrouter', key: 'OPENROUTER_API_KEY', modelKey: 'OPENROUTER_MODEL', model: 'test/openrouter-model', url: 'https://openrouter.ai/api/v1/chat/completions' },
    { id: 'groq', key: 'GROQ_API_KEY', modelKey: 'GROQ_MODEL', model: 'test/groq-model', url: 'https://api.groq.com/openai/v1/chat/completions' },
    { id: 'google', key: 'GOOGLE_AI_API_KEY', modelKey: 'GOOGLE_AI_MODEL', model: 'test/google-model', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' },
  ];
  const calls = [];
  for (const [index, provider] of expected.entries()) {
    process.env[provider.key] = `private-test-key-${index}`;
    process.env[provider.modelKey] = provider.model;
  }
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options: JSON.parse(options.body), authorization: options.headers.Authorization });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Provider response' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const listed = getAIProviders();
    assert.deepEqual(listed.map((provider) => [provider.id, provider.configured, provider.model]), [
      ['openrouter', true, expected[0].model],
      ['groq', true, expected[1].model],
      ['google', true, expected[2].model],
    ]);
    assert.ok(!JSON.stringify(listed).includes('private-test-key'));
    for (const provider of expected) {
      assert.deepEqual(
        await askManuAI([{ role: 'user', content: 'Hello' }], provider.id),
        { content: 'Provider response', sources: [], charts: [] },
      );
    }
    assert.deepEqual(calls.map((call) => call.url), expected.map((provider) => provider.url));
    assert.deepEqual(calls.map((call) => call.options.model), expected.map((provider) => provider.model));
    assert.deepEqual(calls.map((call) => call.authorization), expected.map((_, index) => `Bearer private-test-key-${index}`));
  } finally {
    globalThis.fetch = previous.fetch;
    for (const [key, value] of Object.entries(previous.env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('ManuAI quota errors tell the user to switch providers', async () => {
  const previous = {
    fetch: globalThis.fetch,
    apiKey: process.env.GROQ_API_KEY,
  };
  process.env.GROQ_API_KEY = 'test-groq-key';
  globalThis.fetch = async () => new Response('', { status: 402 });

  try {
    await assert.rejects(askManuAI([], 'groq'), /choose another provider/i);
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.apiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous.apiKey;
  }
});
