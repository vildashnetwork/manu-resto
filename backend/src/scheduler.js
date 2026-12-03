import 'dotenv/config';
import { Customer, Expense, Payment, Product, Sale, Setting } from './models.js';
import { notifyAdmin, notifyUrgentAdmin } from './email.js';
import { sendExpoPush } from './push.js';

export const NOTIFICATION_TIME_ZONE = process.env.NOTIFICATION_TIME_ZONE || 'Africa/Douala';
export const PUSH_REMINDER_INTERVAL = 10 * 60 * 1000;

const SCHEDULER_INTERVAL = 30 * 1000;

const formatterCache = new Map();
let schedulerInterval = null;
let checkInProgress = false;
let lastDailySummaryKey = '';
let lastDailySummaryAttemptAt = 0;
let lastUrgentCheckAt = 0;
let lastPushReminderCheckAt = 0;

function getFormatter(timeZone) {
  if (!formatterCache.has(timeZone)) {
    formatterCache.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }));
  }
  return formatterCache.get(timeZone);
}

export function getZonedDateParts(date, timeZone = NOTIFICATION_TIME_ZONE) {
  const parts = Object.fromEntries(
    getFormatter(timeZone).formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map(({ type, value }) => [type, value])
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: parts.weekday,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function zonedTimeToUtc({ year, month, day, hour = 0, minute = 0 }, timeZone) {
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute);
  let timestamp = targetUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = getZonedDateParts(new Date(timestamp), timeZone);
    const representedUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    const correction = targetUtc - representedUtc;
    timestamp += correction;
    if (correction === 0) break;
  }
  return timestamp;
}

function utcDateParts(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function getReportRanges(date = new Date(), timeZone = NOTIFICATION_TIME_ZONE) {
  const local = getZonedDateParts(date, timeZone);
  const today = { year: local.year, month: local.month, day: local.day };
  const tomorrow = utcDateParts(local.year, local.month, local.day + 1);
  const monthStart = { year: local.year, month: local.month, day: 1 };
  const daysSinceMonday = (new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay() + 6) % 7;
  const weekStartDate = new Date(Date.UTC(local.year, local.month - 1, local.day - daysSinceMonday));
  const weekStart = {
    year: weekStartDate.getUTCFullYear(),
    month: weekStartDate.getUTCMonth() + 1,
    day: weekStartDate.getUTCDate(),
  };

  return {
    today: {
      from: zonedTimeToUtc(today, timeZone),
      to: date.getTime(),
      end: zonedTimeToUtc(tomorrow, timeZone),
    },
    week: { from: zonedTimeToUtc(weekStart, timeZone), to: date.getTime() },
    month: { from: zonedTimeToUtc(monthStart, timeZone), to: date.getTime() },
  };
}

export function getScheduledSummaryKey(date = new Date(), timeZone = NOTIFICATION_TIME_ZONE) {
  const parts = getZonedDateParts(date, timeZone);
  if (parts.minute !== 0) return null;
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')} ${String(parts.hour).padStart(2, '0')}:00`;
}

export function getDueSummaryKey(date = new Date(), timeZone = NOTIFICATION_TIME_ZONE) {
  const parts = getZonedDateParts(date, timeZone);
  if (parts.minute > 5) return null;
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')} ${String(parts.hour).padStart(2, '0')}:00`;
}

function formatAmount(amount) {
  return `FCFA ${amount.toLocaleString('en-US')}`;
}

export function createDebtReminderMessage(customers) {
  const debtors = customers
    .filter((customer) => customer.balance > 0)
    .sort((a, b) => b.balance - a.balance);
  if (!debtors.length) return null;

  const outstandingDebt = debtors.reduce((sum, customer) => sum + customer.balance, 0);
  const message = [
    `Outstanding customer debt is ${formatAmount(outstandingDebt)} across ${debtors.length} customer${debtors.length === 1 ? '' : 's'}.`,
    'This reminder will be sent hourly while any customer balance remains unpaid.',
    '',
    ...debtors.slice(0, 20).map((customer) => `• ${customer.name}: ${formatAmount(customer.balance)}`),
  ];
  if (debtors.length > 20) {
    message.push('', `Showing the 20 largest balances of ${debtors.length} customers.`);
  }
  return message.join('\n');
}

function localDayNumber(date, timeZone) {
  const { year, month, day } = getZonedDateParts(date, timeZone);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function getDaysWithoutSales(lastSaleAt, now = new Date(), timeZone = NOTIFICATION_TIME_ZONE) {
  if (!Number.isFinite(Number(lastSaleAt)) || Number(lastSaleAt) <= 0) return null;
  const lastSale = new Date(Number(lastSaleAt));
  return Math.max(0, localDayNumber(now, timeZone) - localDayNumber(lastSale, timeZone));
}

export function createBusinessReminderMessage({
  customers = [],
  products = [],
  lastSaleAt = null,
  daysWithoutSales = null,
  notifications = {},
}) {
  const alerts = [];
  const debtors = customers.filter((customer) => customer.balance > 0);
  if (notifications.urgentDebt !== false && debtors.length) {
    const debt = debtors.reduce((sum, customer) => sum + customer.balance, 0);
    alerts.push(`Customer debt: FCFA ${debt.toLocaleString()} across ${debtors.length} customer(s)`);
  }

  const tracked = products.filter((product) => product.tracked);
  const outOfStock = tracked.filter((product) => product.stock <= 0);
  if (notifications.outOfStock !== false && outOfStock.length) {
    alerts.push(`Out of stock: ${outOfStock.slice(0, 5).map((product) => product.name).join(', ')}`);
  }
  const lowStock = tracked.filter((product) =>
    product.stock > 0 && product.lowStockThreshold > 0 && product.stock <= product.lowStockThreshold
  );
  if (notifications.lowStock !== false && lowStock.length) {
    alerts.push(`Low stock: ${lowStock.slice(0, 5).map((product) => `${product.name} (${product.stock})`).join(', ')}`);
  }

  if (notifications.noSales !== false && (!lastSaleAt || daysWithoutSales >= 1)) {
    alerts.push(lastSaleAt
      ? `No sales recorded today; last sale was ${daysWithoutSales} day(s) ago`
      : 'No sales have ever been recorded');
  }
  return alerts.length ? alerts.join(' · ').slice(0, 240) : null;
}

async function sendBusinessReminder(date = new Date()) {
  const setting = await Setting.findById('main')
    .select('notifications expoPushTokens notificationState.businessReminderLastSentAt')
    .lean();
  if (!setting?.expoPushTokens?.length) return false;

  const [customers, products, latestSale] = await Promise.all([
    setting.notifications?.urgentDebt === false
      ? []
      : Customer.find({ active: true, balance: { $gt: 0 } }).select('name balance').sort({ balance: -1 }).lean(),
    setting.notifications?.lowStock === false && setting.notifications?.outOfStock === false
      ? []
      : Product.find({ active: true, tracked: true }).select('name tracked stock lowStockThreshold').lean(),
    setting.notifications?.noSales === false
      ? null
      : Sale.findOne({ status: 'completed' }).select('created_at').sort({ created_at: -1 }).lean(),
  ]);
  const lastSaleAt = latestSale?.created_at || null;
  const message = createBusinessReminderMessage({
    customers,
    products,
    lastSaleAt,
    daysWithoutSales: getDaysWithoutSales(lastSaleAt, date),
    notifications: setting.notifications || {},
  });
  if (!message) return false;

  const now = date.getTime();
  const previous = setting.notificationState?.businessReminderLastSentAt || 0;
  if (now - previous < PUSH_REMINDER_INTERVAL) return false;
  const claim = await Setting.updateOne(
    {
      _id: 'main',
      $or: [
        { 'notificationState.businessReminderLastSentAt': { $lte: now - PUSH_REMINDER_INTERVAL } },
        { 'notificationState.businessReminderLastSentAt': { $exists: false } },
      ],
    },
    { $set: { 'notificationState.businessReminderLastSentAt': now } }
  );
  if (claim.modifiedCount !== 1) return false;

  return sendExpoPush(setting.expoPushTokens, {
    title: 'Manu’s Resto · business reminder',
    body: message,
    data: { type: 'businessReminder' },
  });
}

function formatDate(date, timeZone) {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone }).format(date);
}

async function getAggregateSales(from, to) {
  const sales = await Sale.find({ created_at: { $gte: from, $lt: to }, status: 'completed' })
    .select('total credit_amount')
    .lean();
  return sales.reduce((total, sale) => total + sale.total, 0);
}

export async function sendDailySummaryNotification(now = new Date()) {
  const setting = await Setting.findById('main').lean();
  if (!setting?.adminEmail) {
    console.warn('Daily summary skipped: set a recipient email in Settings.');
    return false;
  }
  if (!setting.notifications?.dailySummary) {
    console.info('Daily summary skipped: daily summary emails are disabled in Settings.');
    return false;
  }

  const { today, week, month } = getReportRanges(now);
  const [sales, payments, expenses, customers, products, weekSales, monthSales] = await Promise.all([
    Sale.find({ created_at: { $gte: today.from, $lt: today.end }, status: 'completed' })
      .select('total paid_amount credit_amount')
      .lean(),
    Payment.find({ created_at: { $gte: today.from, $lt: today.end }, status: 'ok' })
      .select('kind method amount')
      .lean(),
    Expense.find({ created_at: { $gte: today.from, $lt: today.end } })
      .select('category amount')
      .lean(),
    Customer.find({ active: true }).select('name balance').lean(),
    Product.find({ active: true, tracked: true }).select('name category unit stock lowStockThreshold').lean(),
    getAggregateSales(week.from, week.to + 1),
    getAggregateSales(month.from, month.to + 1),
  ]);

  const saleTotal = sales.reduce((sum, sale) => sum + sale.total, 0);
  const goodsMethod = 'Payment by Goods (Stock Exchange)';
  const cashCollected = payments
    .filter((payment) => payment.method === 'Cash')
    .reduce((sum, payment) => sum + payment.amount, 0);
  const salesMoneyReceived = payments
    .filter((payment) => payment.kind === 'sale' && payment.method !== goodsMethod)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const goodsReceived = payments
    .filter((payment) => payment.method === goodsMethod)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const debtRecovered = payments
    .filter((payment) => payment.kind === 'repayment' && payment.method !== goodsMethod)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const expenseTotal = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const debtors = customers
    .filter((customer) => customer.balance > 0)
    .sort((a, b) => b.balance - a.balance);
  const outstandingDebt = debtors.reduce((sum, customer) => sum + customer.balance, 0);
  const outOfStock = products.filter((product) => product.stock <= 0);
  const lowStock = products.filter((product) =>
    product.stock > 0 && product.lowStockThreshold > 0 && product.stock <= product.lowStockThreshold
  );
  const trackedTotals = products.reduce((totals, product) => {
    totals.total += product.stock;
    if (product.category === 'Drinks') totals.drinks += product.stock;
    if (product.category === 'Meals') totals.meals += product.stock;
    return totals;
  }, { total: 0, drinks: 0, meals: 0 });

  const lines = [
    `Business summary · ${formatDate(now, NOTIFICATION_TIME_ZONE)} (${NOTIFICATION_TIME_ZONE})`,
    '',
    `Today's sales: ${formatAmount(saleTotal)}`,
    `Sales this week: ${formatAmount(weekSales)}`,
    `Sales this month: ${formatAmount(monthSales)}`,
    `Actual cash collected today: ${formatAmount(cashCollected)}`,
    `Money received from sales by all payment methods: ${formatAmount(salesMoneyReceived)}`,
    `Customer debt repaid today: ${formatAmount(debtRecovered)}`,
    `Goods received as debt payment (not cash): ${formatAmount(goodsReceived)}`,
    `Expenses today: ${formatAmount(expenseTotal)}`,
    '',
    `Outstanding customer debt: ${formatAmount(outstandingDebt)} across ${debtors.length} customers`,
    `Tracked stock: ${trackedTotals.total} total · ${trackedTotals.drinks} drinks · ${trackedTotals.meals} food plates`,
    `Out of stock: ${outOfStock.length} · low stock: ${lowStock.length}`,
  ];

  if (debtors.length) {
    lines.push('', 'Customers owing the most:');
    for (const customer of debtors.slice(0, 5)) {
      lines.push(`• ${customer.name}: ${formatAmount(customer.balance)}`);
    }
  }
  if (outOfStock.length) {
    lines.push('', 'Out-of-stock products:', ...outOfStock.slice(0, 10).map((product) => `• ${product.name}`));
  }
  if (lowStock.length) {
    lines.push('', 'Low-stock products:', ...lowStock.slice(0, 10).map((product) =>
      `• ${product.name}: ${product.stock} ${product.unit || 'units'}`
    ));
  }
  if (expenses.length) {
    lines.push('', 'Expenses today:', ...expenses.slice(0, 10).map((expense) =>
      `• ${expense.category}: ${formatAmount(expense.amount)}`
    ));
  }

  return notifyAdmin(
    'dailySummary',
    `Business summary · ${formatDate(now, NOTIFICATION_TIME_ZONE)}`,
    lines.join('\n')
  );
}

async function sendUrgentDebtNotification(now = Date.now()) {
  const setting = await Setting.findById('main').lean();
  if (!setting || setting.notifications?.urgentDebt === false) return false;

  const customers = await Customer.find({ active: true, balance: { $gt: 0 } })
    .select('name balance')
    .sort({ balance: -1 })
    .lean();
  const message = createDebtReminderMessage(customers);
  if (!message) return false;
  return notifyUrgentAdmin('urgentDebt', 'Hourly reminder · outstanding customer debt', message, now);
}

async function sendOutOfStockNotification(now = Date.now()) {
  const setting = await Setting.findById('main').lean();
  if (!setting || setting.notifications?.outOfStock === false) return false;

  const products = await Product.find({ active: true, tracked: true, stock: { $lte: 0 } })
    .select('name unit')
    .sort({ name: 1 })
    .lean();
  if (!products.length) return false;

  const message = [
    `${products.length} tracked ${products.length === 1 ? 'product is' : 'products are'} out of stock:`,
    ...products.slice(0, 20).map((product) => `• ${product.name}`),
  ].join('\n');
  return notifyUrgentAdmin('outOfStock', 'Urgent · tracked products out of stock', message, now);
}

export async function checkAndSend(date = new Date()) {
  if (checkInProgress) return;
  checkInProgress = true;
  try {
    const summaryKey = getDueSummaryKey(date);
    if (
      summaryKey
      && summaryKey !== lastDailySummaryKey
      && date.getTime() - lastDailySummaryAttemptAt >= 60 * 1000
    ) {
      lastDailySummaryAttemptAt = date.getTime();
      const setting = await Setting.findById('main').select('notificationState.dailySummaryLastSentKey').lean();
      if (setting?.notificationState?.dailySummaryLastSentKey === summaryKey) {
        lastDailySummaryKey = summaryKey;
      } else {
        const sent = await sendDailySummaryNotification(date);
        if (sent) {
          await Setting.updateOne(
            { _id: 'main' },
            { $set: { 'notificationState.dailySummaryLastSentKey': summaryKey } }
          );
          console.info(`Scheduled business summary for ${summaryKey} (${NOTIFICATION_TIME_ZONE}).`);
          lastDailySummaryKey = summaryKey;
        }
      }
    }

    if (date.getTime() - lastUrgentCheckAt >= 5 * 60 * 1000) {
      lastUrgentCheckAt = date.getTime();
      await Promise.all([
        sendUrgentDebtNotification(date.getTime()),
        sendOutOfStockNotification(date.getTime()),
      ]);
    }

    if (date.getTime() - lastPushReminderCheckAt >= PUSH_REMINDER_INTERVAL) {
      lastPushReminderCheckAt = date.getTime();
      await sendBusinessReminder(date);
    }
  } catch (error) {
    console.error('Notification scheduler check failed:', error.message || error);
  } finally {
    checkInProgress = false;
  }
}

export function startNotificationScheduler() {
  if (schedulerInterval) return schedulerInterval;

  console.info(`Notification scheduler started · ${NOTIFICATION_TIME_ZONE}`);
  console.info(`Business summary emails: every hour at :00 (${NOTIFICATION_TIME_ZONE})`);
  console.info('Active business push reminders: every 10 minutes.');
  void checkAndSend();
  schedulerInterval = setInterval(() => void checkAndSend(), SCHEDULER_INTERVAL);
  return schedulerInterval;
}

export { sendUrgentDebtNotification };
