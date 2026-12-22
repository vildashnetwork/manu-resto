import {
  Customer,
  CustomerActivity,
  Expense,
  Ledger,
  Notification,
  Payment,
  Product,
  Sale,
  StockIntake,
  StockMovement,
} from './models.js';

const DAY = 24 * 60 * 60 * 1000;
const TIME_ZONE = 'Africa/Douala';

const PROVIDERS = {
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    modelEnv: 'OPENROUTER_MODEL',
    defaultModel: 'z-ai/glm-5.4',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  },
  deploy: {
    id: 'deploy',
    name: 'Deploy',
    apiKeyEnv: 'DEPLOY_API_KEY',
    modelEnv: 'DEPLOY_MODEL',
    defaultModel: 'deepseek-ai/deepseek-v4.1-flash-1017',
    endpoint: 'https://api.deploy.com/api/v1/chat/completions',
  },
  google: {
    id: 'google',
    name: 'Google AI',
    apiKeyEnv: 'GOOGLE_AI_API_KEY',
    modelEnv: 'GOOGLE_AI_MODEL',
    defaultModel: 'gemini-4-hydrogen',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  },
  aimlapi: {
    id: 'aimlapi',
    name: 'AI/ML API',
    apiKeyEnv: 'AIMLAPI_API_KEY',
    modelEnv: 'AIMLAPI_MODEL',
    defaultModel: 'alibaba/qwen3.7-max',
    endpoint: 'https://api.aimlapi.com/v1/chat/completions',
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    apiKeyEnv: 'GROQ_API_KEY',
    modelEnv: 'GROQ_MODEL',
    defaultModel: 'openai/gpt-oss-20b',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
  },
};

function providerModel(provider) {
  const configuredModel = process.env[provider.modelEnv];
  if (provider.id === 'groq' && (
    !configuredModel || configuredModel === 'openai/gpt-oss-120b'
  )) return provider.defaultModel;
  return configuredModel || provider.defaultModel;
}

export function getAIProviders() {
  return Object.values(PROVIDERS).map((provider) => ({
    id: provider.id,
    name: provider.name,
    model: providerModel(provider),
    configured: Boolean(process.env[provider.apiKeyEnv]),
  }));
}

function providerConfig(providerId) {
  const provider = PROVIDERS[providerId];
  if (!provider) {
    const error = new Error('Choose OpenRouter, Deploy, Google AI, AI/ML API, or Groq.');
    error.status = 400;
    error.expose = true;
    throw error;
  }
  const apiKey = process.env[provider.apiKeyEnv];
  if (!apiKey) {
    const error = new Error(`${provider.name} is not configured. Add ${provider.apiKeyEnv} to the backend environment.`);
    error.status = 503;
    error.expose = true;
    throw error;
  }
  return {
    ...provider,
    apiKey,
    model: providerModel(provider),
  };
}

function providerError(provider, status) {
  const messages = {
    400: `${provider.name} rejected this model request. Check that ${provider.model} supports tool calling.`,
    401: `${provider.name} rejected its API key. Replace ${provider.apiKeyEnv} with a valid key.`,
    402: `${provider.name} has insufficient credits or quota. Add credits or choose another provider below.`,
    403: `${provider.name} denied this request. Check the API key permissions or choose another provider.`,
    404: `${provider.name} could not find model "${provider.model}". Check ${provider.modelEnv}.`,
    413: `${provider.name} rejected this conversation because it is too large. Start a new chat.`,
    429: `${provider.name} is rate-limited or out of quota. Wait or choose another provider below.`,
  };
  const error = new Error(messages[status] || `${provider.name} is temporarily unavailable. Please try again or choose another provider.`);
  error.status = status === 429 ? 429 : status === 400 ? 400 : 502;
  error.expose = true;
  return error;
}

function responseText(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part === 'string' ? part : (part?.type === 'text' && typeof part.text === 'string' ? part.text : '')))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function serializeToolResult(name, result) {
  const content = JSON.stringify(result);
  if (content.length <= 24000) return content;
  return JSON.stringify({
    error: `The ${name} result is too large to analyze safely. Narrow the question and try again.`,
  });
}

async function requestAssistantMessage(provider, messages, includeTools = true) {
  let response;
  try {
    response = await fetch(provider.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
        ...(provider.id === 'openrouter' ? {
          'X-Title': "Manu's Resto Manager",
          ...(process.env.OPENROUTER_SITE_URL ? { 'HTTP-Referer': process.env.OPENROUTER_SITE_URL } : {}),
        } : {}),
      },
      body: JSON.stringify({
        model: provider.model,
        messages,
        ...(includeTools ? { tools: AI_TOOLS, tool_choice: 'auto' } : {}),
        temperature: 0.35,
        max_tokens: 1400,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    const error = new Error(`ManuAI could not reach ${provider.name}. Please try again or choose another provider.`);
    error.status = 502;
    error.expose = true;
    error.cause = cause;
    throw error;
  }
  if (!response.ok) {
    console.error(`${provider.name} request failed (HTTP ${response.status}).`);
    throw providerError(provider, response.status);
  }
  let payload;
  try {
    payload = await response.json();
  } catch (cause) {
    const error = new Error(`${provider.name} returned an invalid response. Please try again.`);
    error.status = 502;
    error.expose = true;
    error.cause = cause;
    throw error;
  }
  return payload.choices?.[0]?.message || null;
}

const periodSchema = {
  type: 'string',
  enum: ['today', 'yesterday', '7_days', '30_days', 'all'],
};

export const AI_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_business_summary',
      description: 'Get accurate business totals for a date period, including sales, cash, goods payments, expenses, current debt, and stock alerts.',
      parameters: { type: 'object', properties: { period: periodSchema }, required: ['period'], additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_customers',
      description: 'Search customer names, phone numbers, or customer codes and return current debt, credit limit, and available credit as separate clearly labeled values.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_customer_history',
      description: 'Use for any question about a specific customer’s amount owed, credit limit, purchases, goods brought in as payment, payments, or account history. Returns exact current debt separately from credit limit and complete lifetime purchases grouped by product. Search by customer name, phone, or code.',
      parameters: { type: 'object', properties: { customer: { type: 'string' } }, required: ['customer'], additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_products',
      description: 'Search active products and return selling price, cost, stock tracking, and available stock.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_sales',
      description: 'List sales with line items and payment methods for a period. Optionally filter by customer or product name.',
      parameters: {
        type: 'object',
        properties: {
          period: periodSchema,
          limit: { type: 'integer', minimum: 1, maximum: 100 },
          customer: { type: 'string' },
          product: { type: 'string' },
        },
        required: ['period'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_expenses',
      description: 'List business expenses and payment methods for a period.',
      parameters: {
        type: 'object',
        properties: { period: periodSchema, limit: { type: 'integer', minimum: 1, maximum: 100 } },
        required: ['period'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_stock_movements',
      description: 'List incoming and outgoing stock changes, including exchanges and goods accepted as debt payment.',
      parameters: {
        type: 'object',
        properties: {
          period: periodSchema,
          limit: { type: 'integer', minimum: 1, maximum: 100 },
          product: { type: 'string' },
        },
        required: ['period'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_stock_intakes',
      description: 'List quantities of products received into stock (opening quantities, purchases, and positive stock adjustments) for a date period. This is stock reference data, not sales or cash.',
      parameters: {
        type: 'object',
        properties: {
          period: periodSchema,
          limit: { type: 'integer', minimum: 1, maximum: 100 },
          product: { type: 'string' },
        },
        required: ['period'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_business_trend',
      description: 'Get daily sales, cash collected, and expenses for a chart. Use this when the user asks for a chart, graph, curve, or trend.',
      parameters: {
        type: 'object',
        properties: { period: { type: 'string', enum: ['7_days', '30_days'] } },
        required: ['period'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_recent_email_notifications',
      description: 'List recent notification emails and their delivery status.',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } },
        required: [],
        additionalProperties: false,
      },
    },
  },
];

function localDayStart(timestamp) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp));
  const part = (type) => Number(parts.find((item) => item.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) - (60 * 60 * 1000);
}

export function resolvePeriod(period, timestamp = Date.now()) {
  const today = localDayStart(timestamp);
  if (period === 'all') return { from: 0, to: timestamp };
  if (period === 'today') return { from: today, to: timestamp };
  if (period === 'yesterday') return { from: today - DAY, to: today - 1 };
  if (period === '7_days') return { from: today - (6 * DAY), to: timestamp };
  if (period === '30_days') return { from: today - (29 * DAY), to: timestamp };
  throw new Error('Choose a supported date period.');
}

function searchRegex(query) {
  const value = typeof query === 'string' ? query.trim().slice(0, 100) : '';
  if (!value) throw new Error('Enter a search term.');
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

export function buildCustomerAccountFacts(customer) {
  const currentBalance = Number.isFinite(Number(customer.balance)) ? Number(customer.balance) : 0;
  const creditLimit = Number.isFinite(Number(customer.creditLimit)) ? Math.max(0, Number(customer.creditLimit)) : 0;
  return {
    currentBalance,
    amountOwed: Math.max(0, currentBalance),
    creditInFavor: Math.max(0, -currentBalance),
    creditLimit,
    availableCredit: creditLimit > 0 ? Math.max(0, creditLimit - currentBalance) : null,
    overLimitBy: creditLimit > 0 ? Math.max(0, currentBalance - creditLimit) : 0,
  };
}

function boundedLimit(value, fallback = 30, maximum = 100) {
  return Number.isSafeInteger(value) ? Math.min(maximum, Math.max(1, value)) : fallback;
}

function dateLabel(timestamp) {
  return new Intl.DateTimeFormat('en', {
    timeZone: TIME_ZONE,
    month: 'short',
    day: 'numeric',
  }).format(new Date(timestamp));
}

export function buildBusinessTrend({ period, now = Date.now(), sales, payments, expenses }) {
  const days = period === '7_days' ? 7 : period === '30_days' ? 30 : 0;
  if (!days) throw new Error('Choose a supported chart period.');
  const today = localDayStart(now);
  const from = today - ((days - 1) * DAY);
  const points = Array.from({ length: days }, (_, index) => {
    const date = from + (index * DAY);
    return { date, label: dateLabel(date), sales: 0, cashCollected: 0, expenses: 0 };
  });
  const pointByDay = new Map(points.map((point) => [point.date, point]));
  for (const sale of sales) {
    const point = pointByDay.get(localDayStart(sale.created_at));
    if (point && sale.status === 'completed') point.sales += sale.total;
  }
  for (const payment of payments) {
    const point = pointByDay.get(localDayStart(payment.created_at));
    if (point && payment.status === 'ok' && payment.method === 'Cash') point.cashCollected += payment.amount;
  }
  for (const expense of expenses) {
    const point = pointByDay.get(localDayStart(expense.created_at));
    if (point) point.expenses += expense.amount;
  }
  return { type: 'business-trend', period, points };
}

export function buildBusinessTrendFromAggregates({ period, now = Date.now(), sales, payments, expenses }) {
  const trend = buildBusinessTrend({ period, now, sales: [], payments: [], expenses: [] });
  const pointByDay = new Map(trend.points.map((point) => [point.date, point]));
  const applyDailyTotals = (rows, key, field) => {
    for (const row of rows) {
      const [year, month, day] = row.day.split('-').map(Number);
      const point = pointByDay.get(localDayStart(Date.UTC(year, month - 1, day, 12)));
      if (point) point[field] = row[key];
    }
  };
  applyDailyTotals(sales, 'total', 'sales');
  applyDailyTotals(payments, 'total', 'cashCollected');
  applyDailyTotals(expenses, 'total', 'expenses');
  return trend;
}

export function buildBusinessSummary({ period, sales, payments, expenses, customers, products }) {
  const saleTotals = sales[0] || { count: 0, total: 0, credit: 0 };
  const expenseTotals = expenses[0] || { total: 0, cash: 0 };
  const customerTotals = customers[0] || { debt: 0, owing: 0 };
  const productTotals = products[0] || { stock: 0, lowStock: [] };
  const goodsMethod = 'Payment by Goods (Stock Exchange)';
  const moneyPayments = payments.filter((payment) => payment._id.method !== goodsMethod);
  const cashCollected = payments
    .filter((payment) => payment._id.method === 'Cash')
    .reduce((sum, payment) => sum + payment.total, 0);
  const goodsReceived = payments
    .filter((payment) => payment._id.method === goodsMethod)
    .reduce((sum, payment) => sum + payment.total, 0);
  return {
    period,
    timezone: TIME_ZONE,
    salesCount: saleTotals.count,
    totalSales: saleTotals.total,
    creditSales: saleTotals.credit,
    cashCollected,
    moneyPaymentsReceived: moneyPayments.reduce((sum, payment) => sum + payment.total, 0),
    goodsReceivedAsPayment: goodsReceived,
    moneyDebtRecovered: payments
      .filter((payment) => payment._id.kind === 'repayment' && payment._id.method !== goodsMethod)
      .reduce((sum, payment) => sum + payment.total, 0),
    expenses: expenseTotals.total,
    cashExpenses: expenseTotals.cash,
    expectedCashMovement: cashCollected - expenseTotals.cash,
    outstandingDebtNow: customerTotals.debt,
    customersOwing: customerTotals.owing,
    trackedStockUnits: productTotals.stock,
    lowStockProducts: productTotals.lowStock.filter(Boolean),
  };
}

async function businessSummary(period) {
  const { from, to } = resolvePeriod(period);
  const createdAt = { $gte: from, $lte: to };
  const [sales, payments, expenses, customers, products] = await Promise.all([
    Sale.aggregate([
      { $match: { created_at: createdAt, status: 'completed' } },
      { $group: {
        _id: null,
        count: { $sum: 1 },
        total: { $sum: '$total' },
        credit: { $sum: '$credit_amount' },
      } },
    ]),
    Payment.aggregate([
      { $match: { created_at: createdAt, status: 'ok' } },
      { $group: {
        _id: { kind: '$kind', method: '$method' },
        total: { $sum: '$amount' },
      } },
    ]),
    Expense.aggregate([
      { $match: { created_at: createdAt } },
      { $group: {
        _id: null,
        total: { $sum: '$amount' },
        cash: { $sum: { $cond: [{ $eq: ['$method', 'Cash'] }, '$amount', 0] } },
      } },
    ]),
    Customer.aggregate([
      { $match: { active: true } },
      { $group: {
        _id: null,
        debt: { $sum: { $cond: [{ $gt: ['$balance', 0] }, '$balance', 0] } },
        owing: { $sum: { $cond: [{ $gt: ['$balance', 0] }, 1, 0] } },
      } },
    ]),
    Product.aggregate([
      { $match: { active: true, tracked: true } },
      { $group: {
        _id: null,
        stock: { $sum: '$stock' },
        lowStock: { $push: { $cond: [
          { $and: [{ $gt: ['$lowStockThreshold', 0] }, { $lte: ['$stock', '$lowStockThreshold'] }] },
          { name: '$name', stock: '$stock', threshold: '$lowStockThreshold' },
          null,
        ] } },
      } },
    ]),
  ]);
  return buildBusinessSummary({ period, sales, payments, expenses, customers, products });
}

async function customerHistory(query) {
  const regex = searchRegex(query);
  const customers = await Customer.find({
    active: true,
    $or: [{ name: regex }, { phone: regex }, { code: regex }],
  }).select('name phone code balance creditLimit notes').sort({ name: 1 }).limit(10).lean();
  if (customers.length === 0) return { matches: [] };
  if (customers.length > 1) {
    return {
      matches: customers.map((customer) => ({
        id: String(customer._id),
        name: customer.name,
        phone: customer.phone,
        code: customer.code,
        account: buildCustomerAccountFacts(customer),
      })),
    };
  }

  const customer = customers[0];
  const [salesAggregate, recentSales, paymentSummary, recentPayments, debtLedgerSummary, recentDebtLedger, settlementAggregate, recentSettlements] = await Promise.all([
    Sale.aggregate([
      { $match: { customerId: customer._id } },
      {
        $facet: {
          totals: [
            { $match: { status: 'completed' } },
            { $group: {
              _id: null,
              completedSaleCount: { $sum: 1 },
              totalValue: { $sum: '$total' },
              paidAtSale: { $sum: '$paid_amount' },
              creditAtSale: { $sum: '$credit_amount' },
            } },
          ],
          items: [
            { $match: { status: 'completed' } },
            { $unwind: '$items' },
            { $group: {
              _id: '$items.product_name',
              quantity: { $sum: '$items.qty' },
              totalValue: { $sum: '$items.line_total' },
            } },
            { $sort: { totalValue: -1, _id: 1 } },
          ],
          cancelled: [
            { $match: { status: 'cancelled' } },
            { $count: 'saleCount' },
          ],
        },
      },
    ]),
    Sale.find({ customerId: customer._id, status: 'completed' })
      .sort({ created_at: -1 }).limit(10)
      .select('receipt_no created_at total paid_amount credit_amount').lean(),
    Payment.aggregate([
      { $match: { customerId: customer._id } },
      { $group: {
        _id: { kind: '$kind', method: '$method', status: '$status' },
        count: { $sum: 1 },
        amount: { $sum: '$amount' },
      } },
      { $sort: { '_id.kind': 1, '_id.status': 1, '_id.method': 1 } },
    ]),
    Payment.find({ customerId: customer._id }).sort({ created_at: -1 }).limit(10)
      .select('kind method amount status created_at').lean(),
    Ledger.aggregate([
      { $match: { customerId: customer._id } },
      { $group: { _id: '$type', count: { $sum: 1 }, netAmount: { $sum: '$amount' } } },
      { $sort: { _id: 1 } },
    ]),
    Ledger.find({ customerId: customer._id }).sort({ created_at: -1 }).limit(10)
      .select('type amount note created_at').lean(),
    CustomerActivity.aggregate([
      { $match: { customerId: customer._id, type: 'goods_settlement' } },
      {
        $facet: {
          totals: [
            { $group: {
              _id: null,
              count: { $sum: 1 },
              cashReceived: { $sum: '$cashAmount' },
              goodsValue: { $sum: '$goodsValue' },
              amountAppliedToDebt: { $sum: '$amountApplied' },
            } },
          ],
          goods: [
            { $unwind: '$incomingItems' },
            { $group: {
              _id: '$incomingItems.product_name',
              quantity: { $sum: '$incomingItems.qty' },
              value: { $sum: '$incomingItems.line_total' },
            } },
            { $sort: { value: -1, _id: 1 } },
          ],
        },
      },
    ]),
    CustomerActivity.find({ customerId: customer._id, type: 'goods_settlement' })
      .sort({ created_at: -1 }).limit(10)
      .select('created_at cashAmount goodsValue amountApplied incomingItems').lean(),
  ]);
  const sales = salesAggregate[0] || { totals: [], items: [], cancelled: [] };
  const purchaseTotals = sales.totals[0] || {};
  const settlements = settlementAggregate[0] || { totals: [], goods: [] };
  const settlementTotals = settlements.totals[0] || {};
  return {
    customer: {
      id: String(customer._id),
      name: customer.name,
      phone: customer.phone,
      code: customer.code,
      notes: customer.notes,
      account: buildCustomerAccountFacts(customer),
    },
    purchases: {
      completedSaleCount: purchaseTotals.completedSaleCount || 0,
      cancelledSaleCount: sales.cancelled[0]?.saleCount || 0,
      totalValue: purchaseTotals.totalValue || 0,
      paidAtSale: purchaseTotals.paidAtSale || 0,
      creditAtSale: purchaseTotals.creditAtSale || 0,
      items: sales.items.map((item) => ({
        product: item._id,
        quantity: item.quantity,
        totalValue: item.totalValue,
      })),
      recentSales: recentSales.map((sale) => ({
        receipt: sale.receipt_no,
        date: sale.created_at,
        total: sale.total,
        paid: sale.paid_amount,
        creditAtSale: sale.credit_amount,
      })),
    },
    payments: {
      totals: paymentSummary.map((entry) => ({
        kind: entry._id.kind,
        method: entry._id.method,
        status: entry._id.status,
        count: entry.count,
        amount: entry.amount,
      })),
      recent: recentPayments.map((payment) => ({
        kind: payment.kind,
        method: payment.method,
        status: payment.status,
        amount: payment.amount,
        date: payment.created_at,
      })),
    },
    debtLedger: {
      totals: debtLedgerSummary.map((entry) => ({
        type: entry._id,
        count: entry.count,
        netAmount: entry.netAmount,
      })),
      recent: recentDebtLedger.map((entry) => ({
        type: entry.type,
        amount: entry.amount,
        note: entry.note,
        date: entry.created_at,
      })),
    },
    goodsSettlements: {
      count: settlementTotals.count || 0,
      cashReceived: settlementTotals.cashReceived || 0,
      goodsValue: settlementTotals.goodsValue || 0,
      amountAppliedToDebt: settlementTotals.amountAppliedToDebt || 0,
      goods: settlements.goods.map((item) => ({
        product: item._id,
        quantity: item.quantity,
        value: item.value,
      })),
      recent: recentSettlements.map((activity) => ({
        date: activity.created_at,
        cash: activity.cashAmount,
        goodsValue: activity.goodsValue,
        amountApplied: activity.amountApplied,
        goods: activity.incomingItems.map((item) => ({
          product: item.product_name,
          quantity: item.qty,
          value: item.line_total,
        })),
      })),
    },
  };
}

export async function runBusinessTool(name, args = {}) {
  if (name === 'get_business_summary') return businessSummary(args.period);
  if (name === 'search_customers') {
    const regex = searchRegex(args.query);
    const customers = await Customer.find({
      active: true,
      $or: [{ name: regex }, { phone: regex }, { code: regex }],
    }).select('name phone code balance creditLimit').sort({ name: 1 }).limit(30).lean();
    return customers.map((customer) => ({
      id: String(customer._id),
      name: customer.name,
      phone: customer.phone,
      code: customer.code,
      account: buildCustomerAccountFacts(customer),
    }));
  }
  if (name === 'get_customer_history') return customerHistory(args.customer);
  if (name === 'search_products') {
    const regex = searchRegex(args.query);
    const products = await Product.find({ active: true, name: regex }).sort({ name: 1 }).limit(50).lean();
    return products.map((product) => ({
      id: String(product._id), name: product.name, category: product.category, unit: product.unit,
      price: product.price, cost: product.cost, tracked: product.tracked, stock: product.stock,
      lowStockThreshold: product.lowStockThreshold, barcode: product.barcode,
    }));
  }
  if (name === 'get_sales') {
    const { from, to } = resolvePeriod(args.period);
    const filter = { created_at: { $gte: from, $lte: to } };
    if (args.customer) filter.customer_name = searchRegex(args.customer);
    if (args.product) filter['items.product_name'] = searchRegex(args.product);
    const sales = await Sale.find(filter).sort({ created_at: -1 }).limit(boundedLimit(args.limit)).lean();
    const saleIds = sales.map((sale) => sale._id);
    const payments = await Payment.find({ saleId: { $in: saleIds }, status: 'ok' }).select('saleId method amount').lean();
    const paymentsBySale = new Map();
    for (const payment of payments) {
      const key = String(payment.saleId);
      paymentsBySale.set(key, [...(paymentsBySale.get(key) || []), { method: payment.method, amount: payment.amount }]);
    }
    return sales.map((sale) => ({
      receipt: sale.receipt_no,
      customer: sale.customer_name,
      date: sale.created_at,
      status: sale.status,
      total: sale.total,
      paid: sale.paid_amount,
      outstanding: sale.credit_amount,
      items: sale.items.map((item) => ({ product: item.product_name, quantity: item.qty, unitPrice: item.unit_price, total: item.line_total })),
      paymentMethods: paymentsBySale.get(String(sale._id)) || [],
    }));
  }
  if (name === 'get_expenses') {
    const { from, to } = resolvePeriod(args.period);
    const expenses = await Expense.find({ created_at: { $gte: from, $lte: to } }).sort({ created_at: -1 }).limit(boundedLimit(args.limit)).lean();
    return expenses.map((expense) => ({ category: expense.category, amount: expense.amount, method: expense.method, note: expense.note, date: expense.created_at }));
  }
  if (name === 'get_stock_movements') {
    const { from, to } = resolvePeriod(args.period);
    const filter = { created_at: { $gte: from, $lte: to } };
    if (args.product) {
      const regex = searchRegex(args.product);
      const products = await Product.find({ name: regex }).select('_id').lean();
      filter.productId = { $in: products.map((product) => product._id) };
    }
    const movements = await StockMovement.find(filter).sort({ created_at: -1 }).limit(boundedLimit(args.limit))
      .populate('productId', 'name unit').lean();
    return movements.map((movement) => ({
      product: movement.productId?.name || 'Deleted product',
      unit: movement.productId?.unit || 'unit',
      type: movement.type,
      quantity: movement.qty,
      note: movement.note,
      date: movement.created_at,
    }));
  }
  if (name === 'get_stock_intakes') {
    const { from, to } = resolvePeriod(args.period);
    const filter = { created_at: { $gte: from, $lte: to } };
    if (args.product) {
      const regex = searchRegex(args.product);
      const products = await Product.find({ name: regex }).select('_id').lean();
      filter.productId = { $in: products.map((product) => product._id) };
    }
    const intakes = await StockIntake.find(filter).sort({ created_at: -1 }).limit(boundedLimit(args.limit))
      .populate('productId', 'name unit').lean();
    return intakes.map((intake) => ({
      product: intake.productId?.name || 'Deleted product',
      unit: intake.productId?.unit || 'unit',
      quantityReceived: intake.qty,
      source: intake.source,
      note: intake.note,
      date: intake.created_at,
      financialImpact: 'Reference only; not a sale or cash receipt.',
    }));
  }
  if (name === 'get_business_trend') {
    const period = args.period;
    const { from, to } = resolvePeriod(period);
    const day = {
      $dateToString: {
        format: '%Y-%m-%d',
        date: { $toDate: '$created_at' },
        timezone: TIME_ZONE,
      },
    };
    const [sales, payments, expenses] = await Promise.all([
      Sale.aggregate([
        { $match: { created_at: { $gte: from, $lte: to } } },
        { $group: {
          _id: day,
          total: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, '$total', 0] } },
        } },
        { $project: { _id: 0, day: '$_id', total: 1 } },
      ]),
      Payment.aggregate([
        { $match: { created_at: { $gte: from, $lte: to } } },
        { $group: {
          _id: day,
          total: { $sum: { $cond: [
            { $and: [{ $eq: ['$status', 'ok'] }, { $eq: ['$method', 'Cash'] }] },
            '$amount',
            0,
          ] } },
        } },
        { $project: { _id: 0, day: '$_id', total: 1 } },
      ]),
      Expense.aggregate([
        { $match: { created_at: { $gte: from, $lte: to } } },
        { $group: { _id: day, total: { $sum: '$amount' } } },
        { $project: { _id: 0, day: '$_id', total: 1 } },
      ]),
    ]);
    return buildBusinessTrendFromAggregates({ period, sales, payments, expenses });
  }
  if (name === 'get_recent_email_notifications') {
    const notifications = await Notification.find().sort({ created_at: -1 }).limit(boundedLimit(args.limit, 20, 50))
      .select('type subject message recipient status created_at').lean();
    return notifications;
  }
  throw new Error(`Unsupported ManuAI data tool: ${name}`);
}

async function askWithProvider(messages, providerId) {
  const provider = providerConfig(providerId);
  const context = [...messages];
  const usedTools = new Set();
  const charts = [];
  const systemPrompt = `You are ManuAI, the friendly and practical business assistant for Manu's Resto. Answer in the user's language and format assistant messages with clear Markdown headings, short paragraphs, lists, and tables where useful. Use the database tools for questions about this business; never invent business figures. For any question about a specific customer's debt, credit, purchases, or account history, always call get_customer_history before answering. Report current debt from customer.account.amountOwed; never confuse it with creditLimit, availableCredit, or creditAtSale. For purchases, use purchases.totalValue and the complete lifetime purchases.items totals; only completed sales count as purchases. If “brought/bought” is ambiguous, distinguish completed purchases from goodsSettlements.goods brought in as debt payment, and label both rather than combining them. Explain calculations in FCFA and distinguish sales revenue, actual cash received, other money payments, goods accepted as payment, and outstanding debt. Goods received to settle existing debt are stock, not purchases or cash sales. Use get_stock_intakes for questions about quantities received or purchased into stock; these are reference data and do not add sales or cash. For advice, clearly separate observed data from your recommendation. If a customer search has multiple matches, ask which customer. Do not claim to change records; your tools are read-only. For requests for a chart, graph, curve, or trend, call get_business_trend and summarize the chart data accurately. Keep private customer details limited to what is needed to answer the user's question. The business timezone is ${TIME_ZONE}.`;
  context.unshift({ role: 'system', content: systemPrompt });
  context.unshift({
    role: 'system',
    content: 'The backend has already calculated business totals and grouped trends; trust those values, never re-sum or estimate totals from recent record lists, and use the dedicated summary or history result when a total is needed. Request independent data tools together in one batch, reuse existing results, and keep the final answer concise.',
  });

  for (let turn = 0; turn < 6; turn += 1) {
    let assistant = await requestAssistantMessage(provider, context);
    if (!assistant) {
      assistant = await requestAssistantMessage(provider, [
        ...context,
        { role: 'system', content: 'Your previous response was empty. Give a clear, concise answer to the user using the conversation and any tool results already provided. Do not call tools.' },
      ], false);
      if (!assistant) {
        const error = new Error(`${provider.name} could not produce an answer. Please try again or choose another provider below.`);
        error.status = 502;
        error.expose = true;
        throw error;
      }
    }
    const calls = assistant.tool_calls || [];
    if (!calls.length) {
      let content = responseText(assistant.content);
      if (!content) {
        const retry = await requestAssistantMessage(provider, [
          ...context,
          { role: 'system', content: 'Your previous response was empty. Give a clear, concise answer to the user using the conversation and any tool results already provided. Do not call tools.' },
        ], false);
        content = responseText(retry?.content);
      }
      if (!content) {
        const error = new Error(`${provider.name} returned no answer. Please try again or choose another provider below.`);
        error.status = 502;
        error.expose = true;
        throw error;
      }
      return { content, sources: [...usedTools], charts, provider: providerId };
    }

    const callsToRun = calls.slice(0, 5);
    context.push({ ...assistant, tool_calls: callsToRun });
    const toolResults = await Promise.all(callsToRun.map(async (call) => {
      const name = call.function?.name;
      let args = {};
      try {
        args = JSON.parse(call.function?.arguments || '{}');
      } catch {
        args = {};
      }
      let result;
      try {
        result = await runBusinessTool(name, args);
      } catch (error) {
        result = { error: error.message || 'The requested data could not be loaded.' };
      }
      return { call, name, result };
    }));
    for (const { call, name, result } of toolResults) {
      usedTools.add(name);
      if (name === 'get_business_trend' && !result.error) charts.push(result);
      context.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: serializeToolResult(name, result),
      });
    }
  }

  const error = new Error('ManuAI needed too many data lookups to answer. Please narrow the question and try again.');
  error.status = 502;
  error.expose = true;
  throw error;
}

export async function askManuAI(messages, providerId = 'openrouter') {
  const configuredProviders = getAIProviders()
    .filter((provider) => provider.configured && provider.id !== providerId)
    .map((provider) => provider.id);
  const providerOrder = [providerId, ...configuredProviders];
  let lastError;

  for (let index = 0; index < providerOrder.length; index += 1) {
    const currentProvider = providerOrder[index];
    try {
      return await askWithProvider(messages, currentProvider);
    } catch (error) {
      lastError = error;
      if (index < providerOrder.length - 1) {
        console.warn(`ManuAI provider ${currentProvider} failed; trying the next configured provider.`);
      }
    }
  }

  const error = new Error('ManuAI is temporarily unable to connect to its AI services. Please try again shortly. Quick answers are still available for live business data.');
  error.status = 503;
  error.expose = true;
  error.cause = lastError;
  throw error;
}

export async function transcribeAudio(audioBuffer, mimeType) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    const error = new Error('Voice questions are unavailable. Add GROQ_API_KEY to the backend environment.');
    error.status = 503;
    error.expose = true;
    throw error;
  }

  const extensions = {
    'audio/mp4': 'm4a',
    'audio/m4a': 'm4a',
    'audio/webm': 'webm',
    'audio/wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
  };
  const normalizedMimeType = String(mimeType || '').split(';', 1)[0].trim().toLowerCase();
  const extension = extensions[normalizedMimeType];
  if (!extension) {
    const error = new Error('This audio format is not supported.');
    error.status = 400;
    error.expose = true;
    throw error;
  }

  let response;
  try {
    const form = new FormData();
    form.append('file', new Blob([audioBuffer], { type: normalizedMimeType }), `voice-question.${extension}`);
    form.append('model', process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo');
    form.append('response_format', 'verbose_json');
    response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(60000),
    });
  } catch (cause) {
    const error = new Error('Groq speech recognition is temporarily unavailable. Please try again.');
    error.status = 502;
    error.expose = true;
    error.cause = cause;
    throw error;
  }

  if (!response.ok) {
    const messages = {
      401: 'Groq rejected its API key. Replace GROQ_API_KEY in the backend environment.',
      413: 'Groq rejected this recording because it is too large.',
      429: 'Groq speech recognition is rate-limited or out of quota. Please try again later.',
    };
    const error = new Error(messages[response.status] || 'Groq could not transcribe this recording. Please try again.');
    error.status = response.status === 429 ? 429 : response.status === 413 ? 413 : 502;
    error.expose = true;
    throw error;
  }

  let result;
  try {
    result = await response.json();
  } catch (cause) {
    const error = new Error('Groq returned an invalid speech recognition response.');
    error.status = 502;
    error.expose = true;
    error.cause = cause;
    throw error;
  }

  if (typeof result.text !== 'string' || !result.text.trim()) {
    const error = new Error('No speech was detected. Try again and speak clearly.');
    error.status = 422;
    error.expose = true;
    throw error;
  }

  return {
    text: result.text.trim(),
    language: typeof result.language === 'string' ? result.language : '',
  };
}

