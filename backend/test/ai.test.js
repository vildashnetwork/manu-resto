import assert from 'node:assert/strict';
import test from 'node:test';
import app from '../src/app.js';
import {
  AI_TOOLS,
  buildBusinessSummary,
  buildBusinessTrend,
  buildBusinessTrendFromAggregates,
  buildCustomerAccountFacts,
  getAIProviders,
  resolvePeriod,
  askManuAI,
  transcribeAudio,
} from '../src/ai.js';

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

test('ManuAI reports customer debt separately from credit limit and available credit', () => {
  assert.deepEqual(buildCustomerAccountFacts({ balance: 12000, creditLimit: 50000 }), {
    currentBalance: 12000,
    amountOwed: 12000,
    creditInFavor: 0,
    creditLimit: 50000,
    availableCredit: 38000,
    overLimitBy: 0,
  });
  assert.deepEqual(buildCustomerAccountFacts({ balance: -2500, creditLimit: 0 }), {
    currentBalance: -2500,
    amountOwed: 0,
    creditInFavor: 2500,
    creditLimit: 0,
    availableCredit: null,
    overLimitBy: 0,
  });
});

test('business summaries calculate totals from compact database aggregates', () => {
  assert.deepEqual(buildBusinessSummary({
    period: '30_days',
    sales: [{ count: 2, total: 15000, credit: 3000 }],
    payments: [
      { _id: { kind: 'sale', method: 'Cash' }, total: 8000 },
      { _id: { kind: 'repayment', method: 'Orange Money' }, total: 2000 },
      { _id: { kind: 'sale', method: 'Payment by Goods (Stock Exchange)' }, total: 500 },
      { _id: { kind: 'repayment', method: 'Payment by Goods (Stock Exchange)' }, total: 300 },
    ],
    expenses: [{ total: 1500, cash: 1000 }],
    customers: [{ debt: 2200, owing: 2 }],
    products: [{ stock: 7, lowStock: [{ name: 'Water', stock: 1, threshold: 2 }, null] }],
  }), {
    period: '30_days',
    timezone: 'Africa/Douala',
    salesCount: 2,
    totalSales: 15000,
    creditSales: 3000,
    cashCollected: 8000,
    moneyPaymentsReceived: 10000,
    goodsReceivedAsPayment: 800,
    moneyDebtRecovered: 2000,
    expenses: 1500,
    cashExpenses: 1000,
    expectedCashMovement: 7000,
    outstandingDebtNow: 2200,
    customersOwing: 2,
    trackedStockUnits: 7,
    lowStockProducts: [{ name: 'Water', stock: 1, threshold: 2 }],
  });
});

test('business trends map pre-aggregated local-day totals to chart points', () => {
  const trend = buildBusinessTrendFromAggregates({
    period: '7_days',
    now: NOW,
    sales: [{ day: '2026-12-03', total: 3200 }],
    payments: [{ day: '2026-12-03', total: 2400 }],
    expenses: [{ day: '2026-12-02', total: 600 }],
  });
  assert.deepEqual(trend.points[5], {
    date: Date.UTC(2026, 11, 1, 23),
    label: 'Dec 2',
    sales: 0,
    cashCollected: 0,
    expenses: 600,
  });
  assert.deepEqual(trend.points[6], {
    date: Date.UTC(2026, 11, 2, 23),
    label: 'Dec 3',
    sales: 3200,
    cashCollected: 2400,
    expenses: 0,
  });
});

test('ManuAI upgrades the legacy Groq 120B default while respecting intentional model overrides', () => {
  const previous = {
    apiKey: process.env.GROQ_API_KEY,
    model: process.env.GROQ_MODEL,
  };
  process.env.GROQ_API_KEY = 'private-test-groq-key';
  try {
    process.env.GROQ_MODEL = 'openai/gpt-oss-120b';
    assert.equal(getAIProviders().find((provider) => provider.id === 'groq').model, 'openai/gpt-oss-20b');
    process.env.GROQ_MODEL = 'openai/gpt-oss-20b';
    assert.equal(getAIProviders().find((provider) => provider.id === 'groq').model, 'openai/gpt-oss-20b');
    process.env.GROQ_MODEL = 'custom/fast-model';
    assert.equal(getAIProviders().find((provider) => provider.id === 'groq').model, 'custom/fast-model');
  } finally {
    if (previous.apiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous.apiKey;
    if (previous.model === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = previous.model;
  }
});

test('Groq voice transcription uploads audio server-side and returns text and language', async () => {
  const previous = {
    fetch: globalThis.fetch,
    apiKey: process.env.GROQ_API_KEY,
    model: process.env.GROQ_STT_MODEL,
  };
  process.env.GROQ_API_KEY = 'private-test-groq-key';
  process.env.GROQ_STT_MODEL = 'whisper-test-model';
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(options.headers.Authorization, 'Bearer private-test-groq-key');
    assert.equal(options.body.get('model'), 'whisper-test-model');
    assert.equal(options.body.get('response_format'), 'verbose_json');
    assert.equal(options.body.get('file').name, 'voice-question.m4a');
    return new Response(JSON.stringify({ text: 'Combien James doit-il ?', language: 'french' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    assert.deepEqual(await transcribeAudio(Buffer.from('test audio'), 'audio/mp4'), {
      text: 'Combien James doit-il ?',
      language: 'french',
    });
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.apiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous.apiKey;
    if (previous.model === undefined) delete process.env.GROQ_STT_MODEL;
    else process.env.GROQ_STT_MODEL = previous.model;
  }
});

test('Groq voice transcription reports a missing backend API key', async () => {
  const previous = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    await assert.rejects(
      transcribeAudio(Buffer.from('test audio'), 'audio/mp4'),
      (error) => error.status === 503 && /GROQ_API_KEY/.test(error.message),
    );
  } finally {
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});

test('voice transcription endpoint validates multipart audio and returns the transcript', async () => {
  const previous = {
    fetch: globalThis.fetch,
    apiKey: process.env.GROQ_API_KEY,
  };
  process.env.GROQ_API_KEY = 'private-test-groq-key';
  globalThis.fetch = async (url, options) => {
    if (url === 'https://api.groq.com/openai/v1/audio/transcriptions') {
      assert.equal(options.body.get('file').type, 'audio/mp4');
      return new Response(JSON.stringify({ text: 'How much does James owe?', language: 'english' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return previous.fetch(url, options);
  };

  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const address = server.address();
    const url = `http://127.0.0.1:${address.port}/api/ai/transcriptions`;
    const invalidForm = new FormData();
    invalidForm.append('audio', new Blob(['not audio'], { type: 'text/plain' }), 'voice-question.txt');
    const invalidResponse = await previous.fetch(url, { method: 'POST', body: invalidForm });
    assert.equal(invalidResponse.status, 400);

    const form = new FormData();
    form.append('audio', new Blob(['voice data'], { type: 'application/octet-stream' }), 'voice-question.m4a');
    const response = await previous.fetch(url, { method: 'POST', body: form });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      transcription: { text: 'How much does James owe?', language: 'english' },
    });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    globalThis.fetch = previous.fetch;
    if (previous.apiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous.apiKey;
  }
});

test('ManuAI tools provide bounded read-only business data lookups', () => {
  const functions = AI_TOOLS.map((tool) => tool.function);
  assert.ok(functions.some((tool) => tool.name === 'get_business_summary'));
  assert.ok(functions.some((tool) => tool.name === 'get_customer_history'));
  assert.ok(functions.some((tool) => tool.name === 'get_stock_movements'));
  assert.ok(functions.some((tool) => tool.name === 'get_stock_intakes'));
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

test('ManuAI reports unavailable AI services without exposing raw provider errors', async () => {
  const previous = {
    fetch: globalThis.fetch,
    apiKey: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL,
  };
  process.env.OPENROUTER_API_KEY = 'test-key';
  process.env.OPENROUTER_MODEL = 'not-a-real-model';
  globalThis.fetch = async () => new Response('', { status: 404 });

  try {
    await assert.rejects(askManuAI([]), /Quick answers are still available/);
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
      'DEPLOY_API_KEY', 'DEPLOY_MODEL',
      'GOOGLE_AI_API_KEY', 'GOOGLE_AI_MODEL',
      'AIMLAPI_API_KEY', 'AIMLAPI_MODEL',
      'GROQ_API_KEY', 'GROQ_MODEL',
    ].map((key) => [key, process.env[key]])),
  };
  const expected = [
    { id: 'openrouter', key: 'OPENROUTER_API_KEY', modelKey: 'OPENROUTER_MODEL', model: 'test/openrouter-model', url: 'https://openrouter.ai/api/v1/chat/completions' },
    { id: 'deploy', key: 'DEPLOY_API_KEY', modelKey: 'DEPLOY_MODEL', model: 'test/deploy-model', url: 'https://api.deploy.com/api/v1/chat/completions' },
    { id: 'google', key: 'GOOGLE_AI_API_KEY', modelKey: 'GOOGLE_AI_MODEL', model: 'test/google-model', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' },
    { id: 'aimlapi', key: 'AIMLAPI_API_KEY', modelKey: 'AIMLAPI_MODEL', model: 'test/aimlapi-model', url: 'https://api.aimlapi.com/v1/chat/completions' },
    { id: 'groq', key: 'GROQ_API_KEY', modelKey: 'GROQ_MODEL', model: 'openai/gpt-oss-20b', url: 'https://api.groq.com/openai/v1/chat/completions' },
  ];
  const calls = [];
  for (const [index, provider] of expected.entries()) {
    process.env[provider.key] = `private-test-key-${index}`;
    if (provider.id === 'groq') delete process.env[provider.modelKey];
    else process.env[provider.modelKey] = provider.model;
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
      ['deploy', true, expected[1].model],
      ['google', true, expected[2].model],
      ['aimlapi', true, expected[3].model],
      ['groq', true, expected[4].model],
    ]);
    assert.ok(!JSON.stringify(listed).includes('private-test-key'));
    for (const provider of expected) {
      assert.deepEqual(
        await askManuAI([{ role: 'user', content: 'Hello' }], provider.id),
        { content: 'Provider response', sources: [], charts: [], provider: provider.id },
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

test('ManuAI quota errors are hidden when all configured providers are exhausted', async () => {
  const previous = {
    fetch: globalThis.fetch,
    apiKey: process.env.DEPLOY_API_KEY,
  };
  process.env.DEPLOY_API_KEY = 'test-deploy-key';
  globalThis.fetch = async () => new Response('', { status: 402 });

  try {
    await assert.rejects(askManuAI([], 'deploy'), /Quick answers are still available/);
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.apiKey === undefined) delete process.env.DEPLOY_API_KEY;
    else process.env.DEPLOY_API_KEY = previous.apiKey;
  }
});

test('ManuAI falls through exhausted providers and answers with configured Deploy', async () => {
  const keys = ['GOOGLE_AI_API_KEY', 'OPENROUTER_API_KEY', 'DEPLOY_API_KEY', 'AIMLAPI_API_KEY', 'GROQ_API_KEY'];
  const previous = {
    fetch: globalThis.fetch,
    env: Object.fromEntries(keys.map((key) => [key, process.env[key]])),
  };
  process.env.GOOGLE_AI_API_KEY = 'test-google-key';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  process.env.DEPLOY_API_KEY = 'test-deploy-key';
  delete process.env.AIMLAPI_API_KEY;
  delete process.env.GROQ_API_KEY;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (url.includes('generativelanguage.googleapis.com')) return new Response('', { status: 429 });
    if (url.includes('openrouter.ai')) return new Response('', { status: 402 });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ManuAI answer from Deploy.' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const answer = await askManuAI([{ role: 'user', content: 'How much did we sell?' }], 'google');
    assert.equal(answer.content, 'ManuAI answer from Deploy.');
    assert.equal(answer.provider, 'deploy');
    assert.deepEqual(calls, [
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      'https://openrouter.ai/api/v1/chat/completions',
      'https://api.deploy.com/api/v1/chat/completions',
    ]);
  } finally {
    globalThis.fetch = previous.fetch;
    for (const [key, value] of Object.entries(previous.env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('ManuAI uses a friendly fallback notice only after every configured provider fails', async () => {
  const keys = ['GOOGLE_AI_API_KEY', 'OPENROUTER_API_KEY', 'DEPLOY_API_KEY', 'AIMLAPI_API_KEY', 'GROQ_API_KEY'];
  const previous = {
    fetch: globalThis.fetch,
    env: Object.fromEntries(keys.map((key) => [key, process.env[key]])),
  };
  process.env.GOOGLE_AI_API_KEY = 'test-google-key';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  process.env.DEPLOY_API_KEY = 'test-deploy-key';
  delete process.env.AIMLAPI_API_KEY;
  delete process.env.GROQ_API_KEY;
  globalThis.fetch = async () => new Response('', { status: 503 });

  try {
    await assert.rejects(
      askManuAI([{ role: 'user', content: 'How much did we sell?' }], 'google'),
      (error) => {
        assert.match(error.message, /ManuAI is temporarily unable to connect/);
        assert.match(error.message, /Quick answers are still available/);
        assert.doesNotMatch(error.message, /Google AI|OpenRouter|HTTP 503/);
        return true;
      },
    );
  } finally {
    globalThis.fetch = previous.fetch;
    for (const [key, value] of Object.entries(previous.env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('ManuAI renders text content blocks returned by compatible providers', async () => {
  const previous = {
    fetch: globalThis.fetch,
    apiKey: process.env.GOOGLE_AI_API_KEY,
  };
  process.env.GOOGLE_AI_API_KEY = 'test-google-key';
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: [{ type: 'text', text: '**Today** looks good.' }] } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  try {
    const answer = await askManuAI([{ role: 'user', content: 'How is business?' }], 'google');
    assert.equal(answer.content, '**Today** looks good.');
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.apiKey === undefined) delete process.env.GOOGLE_AI_API_KEY;
    else process.env.GOOGLE_AI_API_KEY = previous.apiKey;
  }
});

test('ManuAI retries an empty provider response and reports a useful error if it stays empty', async () => {
  const keys = ['GOOGLE_AI_API_KEY', 'OPENROUTER_API_KEY', 'DEPLOY_API_KEY', 'AIMLAPI_API_KEY', 'GROQ_API_KEY'];
  const previous = {
    fetch: globalThis.fetch,
    env: Object.fromEntries(keys.map((key) => [key, process.env[key]])),
  };
  process.env.GOOGLE_AI_API_KEY = 'test-google-key';
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.DEPLOY_API_KEY;
  delete process.env.AIMLAPI_API_KEY;
  delete process.env.GROQ_API_KEY;
  let callCount = 0;
  globalThis.fetch = async (_url, options) => {
    callCount += 1;
    const request = JSON.parse(options.body);
    if (callCount === 1) {
      return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    assert.equal(request.tools, undefined);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Here is the answer.' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const answer = await askManuAI([{ role: 'user', content: 'How is business?' }], 'google');
    assert.equal(answer.content, 'Here is the answer.');
    assert.equal(callCount, 2);

    callCount = 0;
    globalThis.fetch = async () => {
      callCount += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    await assert.rejects(
      askManuAI([{ role: 'user', content: 'How is business?' }], 'google'),
      /Quick answers are still available/i,
    );
    assert.equal(callCount, 2);
  } finally {
    globalThis.fetch = previous.fetch;
    for (const [key, value] of Object.entries(previous.env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
