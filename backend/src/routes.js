import { Router } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import {
  AIMessage,
  AIThread,
  Customer,
  CustomerActivity,
  Expense,
  Ledger,
  Notification,
  Payment,
  Product,
  Sale,
  SaleAdjustment,
  Setting,
  StockIntake,
  StockMovement,
} from './models.js';
import { askManuAI, getAIProviders, transcribeAudio } from './ai.js';
import { notifyAdmin, notifyUrgentAdmin, sendTestEmail } from './email.js';

const router = Router();
const METHODS = ['Cash', 'MTN MoMo', 'Xcash', 'Orange Money', 'Bank transfer'];
const GOODS_METHOD = 'Payment by Goods (Stock Exchange)';
const NOTIFICATION_PREFERENCES = [
  'lowStock', 'creditDebt', 'expenses', 'dailySummary', 'urgentDebt', 'outOfStock',
  'sales', 'stock', 'customerPayments', 'noSales',
];
let lastTestEmailAt = 0;
const now = () => Date.now();
const AUDIO_MIME_TYPES = new Set([
  'audio/m4a', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm',
]);
const AUDIO_MIME_BY_EXTENSION = {
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
};
const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 24 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
  fileFilter(req, file, callback) {
    const declaredMimeType = file.mimetype.split(';', 1)[0].trim().toLowerCase();
    const extension = String(file.originalname || '').split('.').pop().toLowerCase();
    const mimeType = AUDIO_MIME_TYPES.has(declaredMimeType)
      ? declaredMimeType
      : AUDIO_MIME_BY_EXTENSION[extension];
    if (!mimeType) {
      callback(httpError(400, 'Upload a voice recording in a supported audio format.'));
      return;
    }
    file.mimetype = mimeType;
    callback(null, true);
  },
});

function httpError(status, message, code, details) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  if (details) error.details = details;
  return error;
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function receiveVoiceAudio(req, res, next) {
  audioUpload.single('audio')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return next(httpError(
        tooLarge ? 413 : 400,
        tooLarge ? 'Voice recordings must be smaller than 24 MB.' : 'Upload one audio recording using the audio field.',
      ));
    }
    return next(error);
  });
}

function isId(value) {
  return mongoose.isValidObjectId(value);
}

function parseRange(query) {
  const from = Number(query.from ?? 0);
  const to = Number(query.to ?? Date.now());
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) {
    throw httpError(400, 'Invalid date range.');
  }
  return { $gte: from, $lte: to };
}

function parseRecordDate(value, label) {
  const timestamp = value ?? now();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > now()) {
    throw httpError(400, `${label} must be a valid time that is not in the future.`);
  }
  return timestamp;
}

function serializeProduct(product) {
  const value = product.toObject ? product.toObject() : product;
  return {
    ...value,
    id: String(value._id),
    low_stock_threshold: value.lowStockThreshold,
    image_url: value.imageUrl,
  };
}

function serializeCustomer(customer) {
  const value = customer.toObject ? customer.toObject() : customer;
  return {
    ...value,
    id: String(value._id),
    credit_limit: value.creditLimit,
    active: value.active,
  };
}

function serializeSale(sale) {
  const value = sale.toObject ? sale.toObject() : sale;
  return {
    ...value,
    id: String(value._id),
    created_at: value.created_at,
  };
}

function serializeSetting(setting) {
  const value = setting.toObject ? setting.toObject() : setting;
  return {
    pushNotificationsEnabled: Boolean(value.expoPushTokens?.length),
    pushDeviceCount: value.expoPushTokens?.length || 0,
    adminEmail: setting.adminEmail,
    notifications: {
      lowStock: true,
      creditDebt: true,
      expenses: true,
      dailySummary: true,
      urgentDebt: true,
      outOfStock: true,
      sales: true,
      stock: true,
      customerPayments: true,
      noSales: true,
      ...setting.notifications,
    },
    senderEmail: process.env.BREVO_SENDER_EMAIL || '',
    senderConfigured: Boolean(process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL),
  };
}

function getSettings() {
  return Setting.findByIdAndUpdate(
    'main',
    { $setOnInsert: {} },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
}

async function withTransaction(callback) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await callback(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function applyExchangeStockDeltas(deltas, session, action, activityId) {
  const changes = [...deltas.entries()].filter(([, qty]) => qty !== 0);
  if (!changes.length) return;
  const ids = changes.map(([productId]) => productId);
  const products = await Product.find({
    _id: { $in: ids },
    active: true,
    tracked: true,
  }).session(session);
  if (products.length !== ids.length) {
    throw httpError(409, 'All exchange products must remain active with stock tracking enabled.');
  }

  const movements = [];
  for (const [productId, qty] of changes) {
    const product = products.find((item) => String(item._id) === productId);
    const nextStock = product.stock + qty;
    if (!Number.isSafeInteger(nextStock) || nextStock < 0) {
      throw httpError(409, `Not enough stock for ${product.name} to apply this exchange change.`);
    }
    const filter = { _id: product._id, active: true, tracked: true };
    if (qty < 0) filter.stock = { $gte: Math.abs(qty) };
    const updated = await Product.updateOne(filter, { $inc: { stock: qty } }, { session });
    if (updated.modifiedCount !== 1) {
      throw httpError(409, `Not enough stock for ${product.name} to apply this exchange change.`);
    }
    movements.push({
      productId: product._id,
      type: action,
      qty,
      note: action === 'exchange_edit' ? 'Stock adjusted while editing an exchange' : 'Stock adjusted while deleting an exchange',
      refId: activityId,
    });
  }
  await StockMovement.create(movements, { session, ordered: true });
}

router.get('/health', (req, res) => {
  res.json({ status: 'ok', database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
});

router.get('/settings', asyncRoute(async (req, res) => {
  res.json({ settings: serializeSetting(await getSettings()) });
}));

router.put('/settings', asyncRoute(async (req, res) => {
  const { adminEmail, notifications } = req.body;
  if (typeof adminEmail !== 'string') throw httpError(400, 'A notification email address is required.');
  const normalizedEmail = adminEmail.trim().toLowerCase();
  if (normalizedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw httpError(400, 'Enter a valid notification email address.');
  }
  if (!notifications || typeof notifications !== 'object' || Array.isArray(notifications)) {
    throw httpError(400, 'Notification preferences are required.');
  }
  const updates = { adminEmail: normalizedEmail };
  for (const [key, value] of Object.entries(notifications)) {
    if (!NOTIFICATION_PREFERENCES.includes(key)) throw httpError(400, `Unknown ${key} notification preference.`);
    if (typeof value !== 'boolean') throw httpError(400, `Invalid ${key} notification preference.`);
    updates[`notifications.${key}`] = value;
  }

  const setting = await Setting.findByIdAndUpdate(
    'main',
    { $set: updates },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  res.json({ settings: serializeSetting(setting) });
}));

router.post('/settings/push-token', asyncRoute(async (req, res) => {
  const { token } = req.body;
  if (typeof token !== 'string' || !/^(Expo|Exponent)PushToken\[[^\]]+\]$/.test(token)) {
    throw httpError(400, 'A valid Expo push token is required.');
  }
  const setting = await Setting.findByIdAndUpdate(
    'main',
    { $addToSet: { expoPushTokens: token } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  res.json({ registered: true, pushNotificationsEnabled: Boolean(setting.expoPushTokens.length) });
}));

router.delete('/settings/push-token', asyncRoute(async (req, res) => {
  const { token } = req.body;
  if (typeof token !== 'string' || !/^(Expo|Exponent)PushToken\[[^\]]+\]$/.test(token)) {
    throw httpError(400, 'A valid Expo push token is required.');
  }
  const setting = await Setting.findByIdAndUpdate(
    'main',
    { $pull: { expoPushTokens: token } },
    { new: true, runValidators: true }
  );
  res.json({ registered: false, pushNotificationsEnabled: Boolean(setting?.expoPushTokens.length) });
}));

router.post('/settings/test-email', asyncRoute(async (req, res) => {
  const cooldownMs = 60 * 1000;
  const timeRemaining = cooldownMs - (Date.now() - lastTestEmailAt);
  if (timeRemaining > 0) {
    throw httpError(429, `Please wait ${Math.ceil(timeRemaining / 1000)} seconds before sending another test email.`);
  }
  lastTestEmailAt = Date.now();
  try {
    const recipient = await sendTestEmail();
    res.json({ sent: true, recipient });
  } catch (error) {
    lastTestEmailAt = 0;
    throw httpError(502, error.message || 'The test email could not be sent.');
  }
}));

router.get('/notifications/unread-count', asyncRoute(async (req, res) => {
  const count = await Notification.countDocuments({ readAt: null });
  res.json({ unreadCount: count });
}));

router.get('/notifications', asyncRoute(async (req, res) => {
  const limit = Number(req.query.limit ?? 100);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw httpError(400, 'Invalid notification limit.');
  const [notifications, unreadCount] = await Promise.all([
    Notification.find().sort({ created_at: -1, _id: -1 }).limit(limit).lean(),
    Notification.countDocuments({ readAt: null }),
  ]);
  res.json({
    notifications: notifications.map((notification) => ({ ...notification, id: String(notification._id) })),
    unreadCount,
  });
}));

router.patch('/notifications/:id/read', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid notification ID.');
  const notification = await Notification.findByIdAndUpdate(
    req.params.id,
    { $set: { readAt: Date.now() } },
    { new: true }
  ).lean();
  if (!notification) throw httpError(404, 'Notification not found.');
  res.json({ notification: { ...notification, id: String(notification._id) } });
}));

router.post('/notifications/read-all', asyncRoute(async (req, res) => {
  const result = await Notification.updateMany({ readAt: null }, { $set: { readAt: Date.now() } });
  res.json({ markedRead: result.modifiedCount });
}));

router.get('/ai/providers', asyncRoute(async (req, res) => {
  res.json({ providers: getAIProviders() });
}));

router.post('/ai/transcriptions', receiveVoiceAudio, asyncRoute(async (req, res) => {
  if (!req.file?.buffer) throw httpError(400, 'Record a voice question before transcribing it.');
  const transcription = await transcribeAudio(req.file.buffer, req.file.mimetype);
  res.json({ transcription });
}));

router.get('/ai/threads', asyncRoute(async (req, res) => {
  const threads = await AIThread.find().sort({ updated_at: -1 }).limit(100)
    .select('title preview provider created_at updated_at').lean();
  res.json({
    threads: threads.map((thread) => ({
      ...thread,
      id: String(thread._id),
    })),
  });
}));

router.post('/ai/threads', asyncRoute(async (req, res) => {
  const providerId = typeof req.body.provider === 'string' ? req.body.provider : 'groq';
  const provider = getAIProviders().find((item) => item.id === providerId);
  if (!provider) throw httpError(400, 'Choose OpenRouter, Deploy, Google AI, AI/ML API, or Groq.');
  if (!provider.configured) {
    const keyName = provider.id === 'google' ? 'GOOGLE_AI_API_KEY'
      : provider.id === 'aimlapi' ? 'AIMLAPI_API_KEY'
        : `${provider.name.toUpperCase()}_API_KEY`;
    throw httpError(503, `${provider.name} is not configured. Add ${keyName} to the backend environment.`);
  }
  const [thread] = await AIThread.create([{ title: 'New chat', preview: '', provider: providerId }]);
  res.status(201).json({ thread: { ...thread.toObject(), id: String(thread._id) } });
}));

router.get('/ai/threads/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid chat ID.');
  const thread = await AIThread.findById(req.params.id).lean();
  if (!thread) throw httpError(404, 'Chat not found.');
  const messages = await AIMessage.find({ threadId: thread._id }).sort({ created_at: 1, _id: 1 }).limit(200).lean();
  res.json({
    thread: { ...thread, id: String(thread._id) },
    messages: messages.map((message) => ({ ...message, id: String(message._id), threadId: String(message.threadId) })),
  });
}));

router.delete('/ai/threads/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid chat ID.');
  const deleted = await AIThread.findByIdAndDelete(req.params.id);
  if (!deleted) throw httpError(404, 'Chat not found.');
  await AIMessage.deleteMany({ threadId: deleted._id });
  res.json({ deleted: true });
}));

router.post('/ai/threads/:id/messages', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid chat ID.');
  const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
  if (!content) throw httpError(400, 'Write a message before sending it.');
  if (content.length > 4000) throw httpError(400, 'Messages must be 4,000 characters or fewer.');
  const thread = await AIThread.findById(req.params.id);
  if (!thread) throw httpError(404, 'Chat not found.');
  const providerId = typeof req.body.provider === 'string'
    ? req.body.provider
    : (thread.provider || 'openrouter');
  if (!getAIProviders().some((provider) => provider.id === providerId)) {
    throw httpError(400, 'Choose OpenRouter, Deploy, Google AI, AI/ML API, or Groq.');
  }

  let replyTo = null;
  let quotedMessage = null;
  if (req.body.replyTo !== undefined && req.body.replyTo !== null) {
    if (!isId(req.body.replyTo)) throw httpError(400, 'Invalid reply target.');
    quotedMessage = await AIMessage.findOne({ _id: req.body.replyTo, threadId: thread._id }).lean();
    if (!quotedMessage) throw httpError(404, 'The message you are replying to was not found in this chat.');
    replyTo = quotedMessage._id;
  }

  const [userMessage] = await AIMessage.create([{
    threadId: thread._id,
    role: 'user',
    content,
    replyTo,
    provider: providerId,
  }]);
  const previousThread = {
    title: thread.title,
    preview: thread.preview,
    provider: thread.provider,
    updated_at: thread.updated_at,
  };
  const now = Date.now();
  if (thread.title === 'New chat') thread.title = content.replace(/\s+/g, ' ').slice(0, 64);
  thread.preview = content.replace(/\s+/g, ' ').slice(0, 160);
  thread.provider = providerId;
  thread.updated_at = now;
  await thread.save();

  const history = await AIMessage.find({ threadId: thread._id })
    .sort({ created_at: -1, _id: -1 }).limit(24).lean();
  const modelMessages = history.reverse().map((message) => ({ role: message.role, content: message.content }));
  if (quotedMessage) {
    const last = modelMessages[modelMessages.length - 1];
    modelMessages[modelMessages.length - 1] = {
      ...last,
      content: `Replying to this earlier message: "${quotedMessage.content.slice(0, 1000)}"\n\n${last.content}`,
    };
  }
  let answer;
  try {
    answer = await askManuAI(modelMessages, providerId);
  } catch (error) {
    try {
      await AIMessage.deleteOne({ _id: userMessage._id });
      thread.title = previousThread.title;
      thread.preview = previousThread.preview;
      thread.provider = previousThread.provider;
      thread.updated_at = previousThread.updated_at;
      await thread.save();
    } catch (cleanupError) {
      console.error('Could not roll back a failed ManuAI message:', cleanupError);
    }
    throw error;
  }
  const [assistantMessage] = await AIMessage.create([{
    threadId: thread._id,
    role: 'assistant',
    content: answer.content,
    replyTo: userMessage._id,
    provider: answer.provider || providerId,
    sources: answer.sources,
    charts: answer.charts,
  }]);
  thread.preview = answer.content.replace(/\s+/g, ' ').slice(0, 160);
  thread.provider = answer.provider || providerId;
  thread.updated_at = Date.now();
  await thread.save();
  res.status(201).json({
    userMessage: { ...userMessage.toObject(), id: String(userMessage._id) },
    assistantMessage: { ...assistantMessage.toObject(), id: String(assistantMessage._id) },
    thread: { ...thread.toObject(), id: String(thread._id) },
  });
}));

router.get('/products', asyncRoute(async (req, res) => {
  const products = await Product.find({ active: true }).sort({ category: 1, name: 1 }).lean();
  res.json({ products: products.map(serializeProduct) });
}));

router.post('/products', asyncRoute(async (req, res) => {
  const { name, category, unit, price, cost, lowStockThreshold, threshold, tracked, openingStock, imageUrl, barcode } = req.body;
  if (typeof name !== 'string' || !name.trim()) throw httpError(400, 'Product name is required.');
  if (!Number.isSafeInteger(price) || price < 1) throw httpError(400, 'Selling price must be a positive whole number.');
  if (!imageUrl || typeof imageUrl !== 'string' || !/^https:\/\//i.test(imageUrl)) {
    throw httpError(400, 'A valid HTTPS product image URL is required.');
  }
  const normalizedBarcode = typeof barcode === 'string' ? barcode.trim() || null : null;
  if (normalizedBarcode && await Product.exists({ barcode: normalizedBarcode })) {
    throw httpError(409, 'That barcode is already assigned to another product.');
  }
  const initialStock = Number(openingStock || 0);
  if (!Number.isSafeInteger(initialStock) || initialStock < 0) throw httpError(400, 'Opening stock must be a non-negative whole number.');

  const product = await withTransaction(async (session) => {
    const [created] = await Product.create([{
      name: name.trim(),
      category: typeof category === 'string' && category.trim() ? category.trim() : 'Other',
      unit: typeof unit === 'string' && unit.trim() ? unit.trim() : 'unit',
      price,
      cost: Number.isSafeInteger(cost) && cost >= 0 ? cost : 0,
      barcode: normalizedBarcode,
      lowStockThreshold: Number.isSafeInteger(lowStockThreshold ?? threshold) && (lowStockThreshold ?? threshold) >= 0
        ? (lowStockThreshold ?? threshold)
        : 0,
      tracked: Boolean(tracked),
      stock: Boolean(tracked) ? initialStock : 0,
      imageUrl,
    }], { session, ordered: true });

    if (created.tracked && initialStock > 0) {
      await StockMovement.create([{
        productId: created._id,
        type: 'opening',
        qty: initialStock,
        note: 'Opening stock',
      }], { session, ordered: true });
      await StockIntake.create([{
        productId: created._id,
        qty: initialStock,
        source: 'opening',
        note: 'Opening stock',
      }], { session, ordered: true });
    }
    return created;
  });

  if (product.tracked && product.lowStockThreshold > 0 && product.stock <= product.lowStockThreshold) {
    void notifyAdmin('lowStock', 'Low stock alert', `${product.name} has ${product.stock} ${product.unit || 'units'} remaining (threshold: ${product.lowStockThreshold}).`);
  }
  if (product.tracked && product.stock <= 0) {
    void notifyUrgentAdmin('outOfStock', 'Urgent · product out of stock', `${product.name} has run out of stock.`);
  }
  res.status(201).json({ product: serializeProduct(product) });
}));

router.put('/products/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid product ID.');
  const updates = {};
  for (const field of ['price', 'cost', 'lowStockThreshold']) {
    if (req.body[field] !== undefined) {
      if (!Number.isSafeInteger(req.body[field]) || req.body[field] < (field === 'price' ? 1 : 0)) {
        throw httpError(400, `Invalid ${field}.`);
      }
      updates[field] = req.body[field];
    }
  }
  for (const field of ['name', 'category', 'unit']) {
    if (req.body[field] !== undefined) {
      if (typeof req.body[field] !== 'string' || !req.body[field].trim()) throw httpError(400, `Invalid ${field}.`);
      updates[field] = req.body[field].trim();
    }
  }
  if (req.body.imageUrl !== undefined) {
    if (typeof req.body.imageUrl !== 'string' || !/^https:\/\//i.test(req.body.imageUrl)) {
      throw httpError(400, 'A valid HTTPS product image URL is required.');
    }
    updates.imageUrl = req.body.imageUrl;
  }
  if (req.body.barcode !== undefined) {
    const barcode = typeof req.body.barcode === 'string' ? req.body.barcode.trim() || null : null;
    if (barcode && await Product.exists({ barcode, _id: { $ne: req.params.id } })) {
      throw httpError(409, 'That barcode is already assigned to another product.');
    }
    updates.barcode = barcode;
  }
  if (!Object.keys(updates).length) throw httpError(400, 'No supported product fields to update.');
  const previous = await Product.findOne({ _id: req.params.id, active: true }).lean();
  if (!previous) throw httpError(404, 'Product not found.');
  const product = await Product.findOneAndUpdate(
    { _id: req.params.id, active: true },
    { $set: updates },
    { new: true, runValidators: true }
  );
  if (!product) throw httpError(404, 'Product not found.');
  const wasAboveThreshold = previous.tracked && previous.lowStockThreshold > 0 && previous.stock > previous.lowStockThreshold;
  const isAtOrBelowThreshold = product.tracked && product.lowStockThreshold > 0 && product.stock <= product.lowStockThreshold;
  if (wasAboveThreshold && isAtOrBelowThreshold) {
    void notifyAdmin('lowStock', 'Low stock alert', `${product.name} has ${product.stock} ${product.unit || 'units'} remaining (threshold: ${product.lowStockThreshold}).`);
  }
  if (previous.tracked && previous.stock > 0 && product.tracked && product.stock <= 0) {
    void notifyUrgentAdmin('outOfStock', 'Urgent · product out of stock', `${product.name} has run out of stock.`);
  }
  res.json({ product: serializeProduct(product) });
}));

router.post('/stock/movements', asyncRoute(async (req, res) => {
  const { productId, type, qty, note } = req.body;
  if (!isId(productId)) throw httpError(400, 'Invalid product ID.');
  if (!Number.isSafeInteger(qty) || qty === 0) throw httpError(400, 'Quantity must be a non-zero whole number.');
  const addTypes = new Set(['purchase', 'adjust_up']);
  const removeTypes = new Set(['wastage', 'damage', 'complimentary', 'adjust_down']);
  if (!addTypes.has(type) && !removeTypes.has(type)) throw httpError(400, 'Invalid stock movement type.');
  if ((addTypes.has(type) && qty < 0) || (removeTypes.has(type) && qty > 0)) {
    throw httpError(400, 'Quantity sign does not match the stock movement type.');
  }

  const result = await withTransaction(async (session) => {
    const filter = { _id: productId, active: true, tracked: true };
    if (qty < 0) filter.stock = { $gte: Math.abs(qty) };
    const before = await Product.findOne(filter).session(session);
    if (!before) {
      const exists = await Product.exists({ _id: productId, active: true }).session(session);
      if (!exists) throw httpError(404, 'Product not found.');
      throw httpError(409, 'Insufficient stock or stock tracking is disabled.');
    }
    const updated = await Product.findOneAndUpdate(filter, { $inc: { stock: qty } }, { new: true, session });
    if (!updated) {
      throw httpError(409, 'Insufficient stock or stock tracking is disabled.');
    }
    await StockMovement.create([{
      productId,
      type,
      qty,
      note: typeof note === 'string' ? note.trim() || null : null,
    }], { session, ordered: true });
    if (addTypes.has(type)) {
      await StockIntake.create([{
        productId,
        qty,
        source: type === 'purchase' ? 'purchase' : 'adjustment',
        note: typeof note === 'string' ? note.trim() || null : null,
      }], { session, ordered: true });
    }
    return {
      product: updated,
      becameLow: before.lowStockThreshold > 0 && before.stock > before.lowStockThreshold && updated.stock <= updated.lowStockThreshold,
      becameEmpty: before.stock > 0 && updated.stock <= 0,
    };
  });
  if (result.becameLow) {
    void notifyAdmin('lowStock', 'Low stock alert', `${result.product.name} has ${result.product.stock} ${result.product.unit || 'units'} remaining (threshold: ${result.product.lowStockThreshold}).`);
  }
  if (result.becameEmpty) {
    void notifyUrgentAdmin('outOfStock', 'Urgent · product out of stock', `${result.product.name} has run out of stock.`);
  }
  if (!result.becameLow && !result.becameEmpty) {
    void notifyAdmin('stock', 'Stock updated', `${result.product.name}: ${result.product.stock} ${result.product.unit || 'units'} in stock after a ${type.replace(/_/g, ' ')}.`);
  }
  res.status(201).json({ product: serializeProduct(result.product) });
}));

router.get('/stock/movements', asyncRoute(async (req, res) => {
  const limit = Number(req.query.limit ?? 40);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw httpError(400, 'Invalid stock movement limit.');
  const movements = await StockMovement.find().sort({ created_at: -1, _id: -1 }).limit(limit)
    .populate('productId', 'name unit')
    .lean();
  res.json({
    movements: movements.map((movement) => ({
      ...movement,
      id: String(movement._id),
      product_id: movement.productId ? String(movement.productId._id) : null,
      product_name: movement.productId?.name || 'Deleted product',
      unit: movement.productId?.unit || 'unit',
    })),
  });
}));

router.get('/settlements/activities', asyncRoute(async (req, res) => {
  const activities = await CustomerActivity.find({
    type: { $in: ['goods_settlement', 'stock_exchange'] },
  }).sort({ created_at: -1, _id: -1 }).lean();
  res.json({
    activities: activities.map((activity) => ({ ...activity, id: String(activity._id) })),
  });
}));

router.post('/stock/exchanges', asyncRoute(async (req, res) => {
  const { idempotencyKey, outgoingProductId, outgoingQty, incomingProductId, incomingQty, customerName } = req.body;
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) throw httpError(400, 'Idempotency key is required.');
  if (!isId(outgoingProductId) || !isId(incomingProductId) || outgoingProductId === incomingProductId) {
    throw httpError(400, 'Choose two different valid products for the exchange.');
  }
  if (!Number.isSafeInteger(outgoingQty) || outgoingQty < 1 || !Number.isSafeInteger(incomingQty) || incomingQty < 1) {
    throw httpError(400, 'Exchange quantities must be positive whole numbers.');
  }
  const existing = await CustomerActivity.findOne({ idempotencyKey: idempotencyKey.trim() });
  if (existing) return res.json({ duplicate: true, activity: existing });

  try {
    const activity = await withTransaction(async (session) => {
      const products = await Product.find({
        _id: { $in: [outgoingProductId, incomingProductId] },
        active: true,
        tracked: true,
      }).session(session);
      if (products.length !== 2) throw httpError(400, 'Both products must be active and have stock tracking enabled.');
      const outgoing = products.find((product) => String(product._id) === outgoingProductId);
      const incoming = products.find((product) => String(product._id) === incomingProductId);
      if (outgoing.stock < outgoingQty) throw httpError(409, `Not enough stock for ${outgoing.name}.`);
      if (!Number.isSafeInteger(outgoing.price * outgoingQty) || !Number.isSafeInteger(incoming.price * incomingQty) ||
        !Number.isSafeInteger(incoming.stock + incomingQty)) {
        throw httpError(400, 'Exchange quantity or value is too large.');
      }

      const [created] = await CustomerActivity.create([{
        type: 'stock_exchange',
        customer_name: typeof customerName === 'string' ? customerName.trim() || null : null,
        outgoingItems: [{
          productId: outgoing._id, product_name: outgoing.name, unit_price: outgoing.price,
          qty: outgoingQty, line_total: outgoing.price * outgoingQty,
        }],
        incomingItems: [{
          productId: incoming._id, product_name: incoming.name, unit_price: incoming.price,
          qty: incomingQty, line_total: incoming.price * incomingQty,
        }],
        idempotencyKey: idempotencyKey.trim(),
      }], { session, ordered: true });

      const removed = await Product.updateOne(
        { _id: outgoing._id, active: true, tracked: true, stock: { $gte: outgoingQty } },
        { $inc: { stock: -outgoingQty } },
        { session }
      );
      if (removed.modifiedCount !== 1) throw httpError(409, `Not enough stock for ${outgoing.name}.`);
      const added = await Product.updateOne(
        { _id: incoming._id, active: true, tracked: true },
        { $inc: { stock: incomingQty } },
        { session }
      );
      if (added.modifiedCount !== 1) throw httpError(409, `${incoming.name} is no longer available for exchange.`);

      const note = `Exchange: gave ${outgoingQty} ${outgoing.name}; received ${incomingQty} ${incoming.name}.`;
      await StockMovement.create([
        { productId: outgoing._id, type: 'exchange_out', qty: -outgoingQty, note, refId: String(created._id) },
        { productId: incoming._id, type: 'exchange_in', qty: incomingQty, note, refId: String(created._id) },
      ], { session, ordered: true });
      return created;
    });
    res.status(201).json({ duplicate: false, activity });
  } catch (error) {
    if (error.code === 11000) {
      const duplicate = await CustomerActivity.findOne({ idempotencyKey: idempotencyKey.trim() });
      if (duplicate) return res.json({ duplicate: true, activity: duplicate });
    }
    throw error;
  }
}));

router.put('/stock/exchanges/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid exchange ID.');
  const { outgoingProductId, outgoingQty, incomingProductId, incomingQty, customerName } = req.body;
  if (!isId(outgoingProductId) || !isId(incomingProductId) || outgoingProductId === incomingProductId) {
    throw httpError(400, 'Choose two different valid products for the exchange.');
  }
  if (!Number.isSafeInteger(outgoingQty) || outgoingQty < 1 || !Number.isSafeInteger(incomingQty) || incomingQty < 1) {
    throw httpError(400, 'Exchange quantities must be positive whole numbers.');
  }
  if (typeof customerName !== 'undefined' && customerName !== null && typeof customerName !== 'string') {
    throw httpError(400, 'Customer name must be text.');
  }

  const activity = await withTransaction(async (session) => {
    const current = await CustomerActivity.findOne({ _id: req.params.id, type: 'stock_exchange' }).session(session);
    if (!current) throw httpError(404, 'Exchange not found.');
    const productIds = new Set([
      ...current.outgoingItems.map((item) => String(item.productId)),
      ...current.incomingItems.map((item) => String(item.productId)),
      outgoingProductId,
      incomingProductId,
    ]);
    const products = await Product.find({
      _id: { $in: [...productIds] },
      active: true,
      tracked: true,
    }).session(session);
    if (products.length !== productIds.size) {
      throw httpError(409, 'All exchange products must remain active with stock tracking enabled.');
    }

    const outgoing = products.find((product) => String(product._id) === outgoingProductId);
    const incoming = products.find((product) => String(product._id) === incomingProductId);
    if (!Number.isSafeInteger(outgoing.price * outgoingQty) ||
      !Number.isSafeInteger(incoming.price * incomingQty)) {
      throw httpError(400, 'Exchange quantity or value is too large.');
    }

    const deltas = new Map([...productIds].map((productId) => [productId, 0]));
    for (const item of current.outgoingItems) {
      const productId = String(item.productId);
      deltas.set(productId, deltas.get(productId) + item.qty);
    }
    for (const item of current.incomingItems) {
      const productId = String(item.productId);
      deltas.set(productId, deltas.get(productId) - item.qty);
    }
    deltas.set(outgoingProductId, deltas.get(outgoingProductId) - outgoingQty);
    deltas.set(incomingProductId, deltas.get(incomingProductId) + incomingQty);
    await applyExchangeStockDeltas(deltas, session, 'exchange_edit', String(current._id));

    current.outgoingItems = [{
      productId: outgoing._id,
      product_name: outgoing.name,
      unit_price: outgoing.price,
      qty: outgoingQty,
      line_total: outgoing.price * outgoingQty,
    }];
    current.incomingItems = [{
      productId: incoming._id,
      product_name: incoming.name,
      unit_price: incoming.price,
      qty: incomingQty,
      line_total: incoming.price * incomingQty,
    }];
    current.customer_name = typeof customerName === 'string' ? customerName.trim() || null : null;
    await current.save({ session });
    return current;
  });
  res.json({ activity });
}));

router.delete('/stock/exchanges/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid exchange ID.');
  const result = await withTransaction(async (session) => {
    const activity = await CustomerActivity.findOne({ _id: req.params.id, type: 'stock_exchange' }).session(session);
    if (!activity) throw httpError(404, 'Exchange not found.');
    const deltas = new Map();
    for (const item of activity.outgoingItems) {
      const productId = String(item.productId);
      deltas.set(productId, (deltas.get(productId) || 0) + item.qty);
    }
    for (const item of activity.incomingItems) {
      const productId = String(item.productId);
      deltas.set(productId, (deltas.get(productId) || 0) - item.qty);
    }
    await applyExchangeStockDeltas(deltas, session, 'exchange_delete', String(activity._id));
    await activity.deleteOne({ session });
    return { id: String(activity._id) };
  });
  res.json({ deleted: true, ...result });
}));

router.get('/customers', asyncRoute(async (req, res) => {
  const customers = await Customer.find({ active: true }).sort({ name: 1 }).lean();
  res.json({ customers: customers.map(serializeCustomer) });
}));

router.post('/customers', asyncRoute(async (req, res) => {
  const { name, phone, code, creditLimit, openingDebt, notes } = req.body;
  if (typeof name !== 'string' || !name.trim()) throw httpError(400, 'Customer name is required.');
  const limit = creditLimit ?? 0;
  const debt = openingDebt ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 0) throw httpError(400, 'Credit limit must be a non-negative whole number.');
  if (!Number.isSafeInteger(debt) || debt < 0) throw httpError(400, 'Opening debt must be a non-negative whole number.');

  const customer = await withTransaction(async (session) => {
    const [created] = await Customer.create([{
      name: name.trim(),
      phone: typeof phone === 'string' ? phone.trim() || null : null,
      code: typeof code === 'string' ? code.trim() || null : null,
      creditLimit: limit,
      balance: debt,
      notes: typeof notes === 'string' ? notes.trim() || null : null,
    }], { session, ordered: true });
    if (debt > 0) {
      await Ledger.create([{
        customerId: created._id,
        type: 'opening',
        amount: debt,
        ref_type: 'migration',
        note: 'Opening balance (migrated from paper book)',
      }], { session, ordered: true });
    }
    return created;
  });
  if (debt > 0) {
    void notifyAdmin('creditDebt', 'Customer debt added', `${customer.name} has an opening debt of FCFA ${debt.toLocaleString()}. Current balance: FCFA ${customer.balance.toLocaleString()}.`);
  }
  res.status(201).json({ customer: serializeCustomer(customer) });
}));

router.put('/customers/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid customer ID.');
  const { name, phone, code, creditLimit, openingDebt, notes } = req.body;
  if (typeof name !== 'string' && name !== undefined) throw httpError(400, 'Name must be a string.');
  if (typeof creditLimit !== 'undefined' && creditLimit !== null && (!Number.isSafeInteger(creditLimit) || creditLimit < 0)) {
    throw httpError(400, 'Credit limit must be a non-negative whole number or omitted.');
  }
  if (typeof openingDebt !== 'undefined' && openingDebt !== null && (!Number.isSafeInteger(openingDebt) || openingDebt < 0)) {
    throw httpError(400, 'Opening debt must be a non-negative whole number or omitted.');
  }

  const result = await withTransaction(async (session) => {
    const current = await Customer.findOne({ _id: req.params.id, active: true }).session(session);
    if (!current) throw httpError(404, 'Customer not found.');
    if (typeof name === 'string' && name.trim()) current.name = name.trim();
    if (typeof phone === 'string') current.phone = phone.trim() || null;
    if (typeof code === 'string') current.code = code.trim() || null;
    if (typeof creditLimit !== 'undefined') current.creditLimit = creditLimit || 0;
    let debtIncreased = false;
    if (typeof openingDebt !== 'undefined') {
      const debtChange = (openingDebt || 0) - current.balance;
      debtIncreased = debtChange > 0;
      current.balance = openingDebt || 0;
      if (debtChange !== 0) {
        await Ledger.create([{
          customerId: current._id,
          type: 'adjustment',
          amount: debtChange,
          ref_type: 'manual_adjustment',
          note: 'Customer debt adjusted manually',
        }], { session, ordered: true });
      }
    }
    if (typeof notes === 'string') current.notes = notes.trim() || null;
    await current.save({ session });
    return { customer: current, debtIncreased };
  });
  if (result.debtIncreased) {
    void notifyAdmin('creditDebt', 'Customer debt increased', `${result.customer.name}'s recorded debt is now FCFA ${result.customer.balance.toLocaleString()}.`);
  }
  res.json({ customer: serializeCustomer(result.customer) });
}));

router.delete('/customers/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid customer ID.');
  const customer = await Customer.findOne({ _id: req.params.id, active: true });
  if (!customer) throw httpError(404, 'Customer not found.');
  customer.active = false;
  await customer.save();
  res.json({ customer: serializeCustomer(customer) });
}));

router.get('/customers/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid customer ID.');
  const customer = await Customer.findOne({ _id: req.params.id, active: true });
  if (!customer) throw httpError(404, 'Customer not found.');
  res.json({ customer: serializeCustomer(customer) });
}));

router.get('/customers/:id/statement', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid customer ID.');
  const customer = await Customer.exists({ _id: req.params.id, active: true });
  if (!customer) throw httpError(404, 'Customer not found.');
  const [entries, sales] = await Promise.all([
    Ledger.find({ customerId: req.params.id }).sort({ created_at: 1, _id: 1 }).lean(),
    Sale.find({ customerId: req.params.id }).sort({ created_at: 1, _id: 1 }).lean(),
  ]);
  const repaymentIds = entries
    .filter((entry) => entry.type === 'payment' && entry.ref_type === 'payment' && isId(entry.ref_id))
    .map((entry) => entry.ref_id);
  const repaymentPayments = repaymentIds.length
    ? await Payment.find({ _id: { $in: repaymentIds }, kind: 'repayment', settlementId: null })
      .select('method reference status').lean()
    : [];
  const repaymentById = new Map(repaymentPayments.map((payment) => [String(payment._id), payment]));
  const ledgerSaleIds = new Set(entries.filter((entry) => entry.ref_type === 'sale').map((entry) => entry.ref_id));
  const transactions = [
    ...entries.map((entry) => {
      const payment = repaymentById.get(entry.ref_id);
      return payment ? {
        ...entry,
        payment_method: payment.method,
        payment_reference: payment.reference,
        payment_status: payment.status,
      } : entry;
    }),
    ...sales
      .filter((sale) => !ledgerSaleIds.has(String(sale._id)))
      .map((sale) => ({
        _id: sale._id,
        type: 'sale',
        status: sale.status,
        amount: 0,
        transaction_amount: sale.total,
        ref_type: 'sale',
        ref_id: String(sale._id),
        note: `Sale ${sale.receipt_no}${sale.status === 'cancelled' ? ' · cancelled' : ''}`,
        created_at: sale.created_at,
      })),
  ].sort((a, b) => a.created_at - b.created_at || String(a._id).localeCompare(String(b._id)));
  let balance = 0;
  const statement = transactions.map((entry) => {
    balance += entry.amount;
    return { ...entry, id: String(entry._id), balance };
  }).reverse();
  res.json({ statement });
}));

router.get('/customers/:id/transactions/:entryId', asyncRoute(async (req, res) => {
  const { id, entryId } = req.params;
  if (!isId(id) || !isId(entryId)) throw httpError(400, 'Invalid customer transaction.');
  let entry = await Ledger.findOne({ _id: entryId, customerId: id }).lean();
  if (!entry) {
    const sale = await Sale.findOne({ _id: entryId, customerId: id }).lean();
    if (!sale) throw httpError(404, 'Customer transaction not found.');
    const balanceAtSale = await Ledger.aggregate([
      { $match: { customerId: sale.customerId, created_at: { $lte: sale.created_at } } },
      { $group: { _id: null, balance: { $sum: '$amount' } } },
    ]);
    const payments = await Payment.find({ saleId: sale._id }).sort({ created_at: 1 }).lean();
    entry = {
      _id: sale._id,
      id: String(sale._id),
      type: 'sale',
      status: sale.status,
      amount: 0,
      transaction_amount: sale.total,
      ref_type: 'sale',
      ref_id: String(sale._id),
      note: `Sale ${sale.receipt_no}${sale.status === 'cancelled' ? ' · cancelled' : ''}`,
      created_at: sale.created_at,
      balance: balanceAtSale[0]?.balance || 0,
    };
    return res.json({ transaction: { entry, sale, payments, activity: null } });
  }

  let sale = null;
  let payments = [];
  let activity = null;
  if (entry.ref_type === 'sale' && isId(entry.ref_id)) {
    sale = await Sale.findById(entry.ref_id).lean();
    if (sale) payments = await Payment.find({ saleId: sale._id }).sort({ created_at: 1 }).lean();
  } else if (entry.ref_type === 'settlement' && isId(entry.ref_id)) {
    activity = await CustomerActivity.findById(entry.ref_id).lean();
    if (activity) payments = await Payment.find({ settlementId: String(activity._id) }).sort({ created_at: 1 }).lean();
  } else if (entry.ref_type === 'payment' && isId(entry.ref_id)) {
    payments = await Payment.find({ _id: entry.ref_id }).lean();
    const settlementId = payments[0]?.settlementId;
    if (settlementId && isId(settlementId)) activity = await CustomerActivity.findById(settlementId).lean();
  }
  res.json({ transaction: { entry: { ...entry, id: String(entry._id) }, sale, payments, activity } });
}));

router.post('/payments/repayments', asyncRoute(async (req, res) => {
  const { idempotencyKey, customerId, amount, method, reference } = req.body;
  const createdAt = parseRecordDate(req.body.createdAt, 'Payment date');
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) throw httpError(400, 'Idempotency key is required.');
  if (!isId(customerId)) throw httpError(400, 'Select a valid customer.');
  if (!Number.isSafeInteger(amount) || amount < 1) throw httpError(400, 'Amount must be a positive whole number.');
  if (!METHODS.includes(method)) throw httpError(400, 'Invalid payment method.');

  const existing = await Payment.findOne({ idempotencyKey: idempotencyKey.trim() });
  if (existing) return res.json({ duplicate: true, paymentId: String(existing._id) });

  try {
    const result = await withTransaction(async (session) => {
      const customer = await Customer.findOne({ _id: customerId, active: true }).session(session);
      if (!customer) throw httpError(404, 'Customer not found.');
      if (amount > customer.balance) throw httpError(400, `Amount exceeds outstanding balance (${customer.balance}).`);

      const [payment] = await Payment.create([{
        kind: 'repayment',
        customerId,
        method,
        amount,
        reference: typeof reference === 'string' ? reference.trim() || null : null,
        idempotencyKey: idempotencyKey.trim(),
        created_at: createdAt,
      }], { session, ordered: true });
      await Customer.updateOne({ _id: customerId }, { $inc: { balance: -amount } }, { session });
      await Ledger.create([{
        customerId,
        type: 'payment',
        amount: -amount,
        ref_type: 'payment',
        ref_id: String(payment._id),
        note: `Repayment (${method})`,
        created_at: createdAt,
      }], { session, ordered: true });
      return { payment, customerName: customer.name, balance: customer.balance - amount };
    });
    void notifyAdmin(
      'customerPayments',
      'Customer repayment recorded',
      `${result.customerName} paid FCFA ${amount.toLocaleString()} by ${method}. Remaining balance: FCFA ${result.balance.toLocaleString()}.`
    );
    res.status(201).json({ duplicate: false, paymentId: String(result.payment._id) });
  } catch (error) {
    if (error.code === 11000) {
      const duplicate = await Payment.findOne({ idempotencyKey: idempotencyKey.trim() });
      if (duplicate) return res.json({ duplicate: true, paymentId: String(duplicate._id) });
    }
    throw error;
  }
}));

router.put('/payments/repayments/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid repayment ID.');
  const { amount, method, reference } = req.body;
  const createdAt = parseRecordDate(req.body.createdAt, 'Payment date');
  if (!Number.isSafeInteger(amount) || amount < 1) throw httpError(400, 'Amount must be a positive whole number.');
  if (!METHODS.includes(method)) throw httpError(400, 'Invalid payment method.');

  const result = await withTransaction(async (session) => {
    const payment = await Payment.findOne({
      _id: req.params.id,
      kind: 'repayment',
      status: 'ok',
      settlementId: null,
    }).session(session);
    if (!payment) throw httpError(404, 'Editable repayment not found.');
    const customer = await Customer.findById(payment.customerId).session(session);
    if (!customer) throw httpError(404, 'Customer account not found.');
    const ledgerEntry = await Ledger.findOne({
      customerId: customer._id,
      ref_type: 'payment',
      ref_id: String(payment._id),
      type: 'payment',
    }).session(session);
    if (!ledgerEntry) throw httpError(409, 'Repayment statement entry is missing; the repayment was not changed.');

    const newBalance = customer.balance + payment.amount - amount;
    if (newBalance < 0) throw httpError(400, `Amount exceeds the available balance (${customer.balance + payment.amount}).`);
    const balanceChange = payment.amount - amount;

    payment.amount = amount;
    payment.method = method;
    payment.reference = typeof reference === 'string' ? reference.trim() || null : null;
    payment.created_at = createdAt;
    await payment.save({ session });

    ledgerEntry.amount = -amount;
    ledgerEntry.note = `Repayment (${method})`;
    ledgerEntry.created_at = createdAt;
    await ledgerEntry.save({ session });
    if (balanceChange !== 0) {
      await Customer.updateOne({ _id: customer._id }, { $inc: { balance: balanceChange } }, { session });
    }

    return {
      paymentId: String(payment._id),
      customerName: customer.name,
      balance: newBalance,
    };
  });
  void notifyAdmin(
    'customerPayments',
    'Customer repayment updated',
    `${result.customerName}'s repayment was updated. Remaining balance: FCFA ${result.balance.toLocaleString()}.`
  );
  res.json(result);
}));

router.delete('/payments/repayments/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid repayment ID.');
  const result = await withTransaction(async (session) => {
    const payment = await Payment.findOne({
      _id: req.params.id,
      kind: 'repayment',
      status: 'ok',
      settlementId: null,
    }).session(session);
    if (!payment) throw httpError(404, 'Editable repayment not found.');
    const customer = await Customer.findById(payment.customerId).session(session);
    if (!customer) throw httpError(404, 'Customer account not found.');

    const ledgerEntry = await Ledger.findOne({
      customerId: customer._id,
      ref_type: 'payment',
      ref_id: String(payment._id),
      type: 'payment',
    }).session(session);
    if (!ledgerEntry) throw httpError(409, 'Repayment statement entry is missing; the repayment was not deleted.');

    payment.status = 'reversed';
    await payment.save({ session });
    await ledgerEntry.deleteOne({ session });
    await Customer.updateOne({ _id: customer._id }, { $inc: { balance: payment.amount } }, { session });
    return {
      paymentId: String(payment._id),
      customerName: customer.name,
      balance: customer.balance + payment.amount,
    };
  });
  void notifyAdmin(
    'customerPayments',
    'Customer repayment deleted',
    `${result.customerName}'s repayment was removed from the statement. Remaining balance: FCFA ${result.balance.toLocaleString()}.`
  );
  res.json({ deleted: true, ...result });
}));

router.post('/payments/goods-settlements', asyncRoute(async (req, res) => {
  const { idempotencyKey, customerId, cashAmount = 0, goodsItems = [] } = req.body;
  const createdAt = parseRecordDate(req.body.createdAt, 'Payment date');
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) throw httpError(400, 'Idempotency key is required.');
  if (!isId(customerId)) throw httpError(400, 'Select a valid customer.');
  if (!Number.isSafeInteger(cashAmount) || cashAmount < 0) throw httpError(400, 'Cash amount must be a non-negative whole number.');
  if (!Array.isArray(goodsItems) || goodsItems.length > 10) throw httpError(400, 'Choose no more than ten goods items.');
  if (cashAmount === 0 && goodsItems.length === 0) throw httpError(400, 'Enter cash or select goods received.');

  const existing = await CustomerActivity.findOne({ idempotencyKey: idempotencyKey.trim() });
  if (existing) return res.json({ duplicate: true, activity: existing });
  try {
    const result = await withTransaction(async (session) => {
      const customer = await Customer.findOne({ _id: customerId, active: true }).session(session);
      if (!customer) throw httpError(404, 'Customer not found.');
      if (customer.balance <= 0) throw httpError(400, 'This customer has no outstanding debt.');

      const prepared = [];
      for (const item of goodsItems) {
        if (!isId(item.productId) || !Number.isSafeInteger(item.qty) || item.qty < 1) {
          throw httpError(400, 'Each goods item needs a valid product and positive whole-number quantity.');
        }
        const product = await Product.findOne({ _id: item.productId, active: true, tracked: true }).session(session);
        if (!product) throw httpError(400, 'Goods received must be an active, stock-tracked product.');
        if (!Number.isSafeInteger(product.price * item.qty) || !Number.isSafeInteger(product.stock + item.qty)) {
          throw httpError(400, 'Goods quantity or value is too large.');
        }
        prepared.push({
          product,
          item: {
            productId: product._id,
            product_name: product.name,
            unit_price: product.price,
            qty: item.qty,
            line_total: product.price * item.qty,
          },
        });
      }

      const goodsValue = prepared.reduce((sum, item) => sum + item.item.line_total, 0);
      const amountApplied = cashAmount + goodsValue;
      if (!Number.isSafeInteger(amountApplied) || amountApplied > customer.balance) {
        throw httpError(400, `Payment exceeds outstanding balance (${customer.balance}).`);
      }
      const [activity] = await CustomerActivity.create([{
        type: 'goods_settlement',
        customerId: customer._id,
        customer_name: customer.name,
        cashAmount,
        goodsValue,
        amountApplied,
        incomingItems: prepared.map(({ item }) => item),
        idempotencyKey: idempotencyKey.trim(),
        created_at: createdAt,
      }], { session, ordered: true });

      const paymentRows = [];
      if (cashAmount > 0) paymentRows.push({
        kind: 'repayment', customerId: customer._id, method: 'Cash', amount: cashAmount,
        settlementId: String(activity._id), idempotencyKey: `${idempotencyKey.trim()}:cash`, created_at: createdAt,
      });
      if (goodsValue > 0) paymentRows.push({
        kind: 'repayment', customerId: customer._id, method: GOODS_METHOD, amount: goodsValue,
        settlementId: String(activity._id), idempotencyKey: `${idempotencyKey.trim()}:goods`, created_at: createdAt,
      });
      await Payment.create(paymentRows, { session, ordered: true });
      await Customer.updateOne({ _id: customer._id }, { $inc: { balance: -amountApplied } }, { session });
      await Ledger.create([{
        customerId: customer._id,
        type: 'payment',
        amount: -amountApplied,
        ref_type: 'settlement',
        ref_id: String(activity._id),
        note: `Debt settled with ${cashAmount ? `FCFA ${cashAmount.toLocaleString()} cash` : 'goods'}${goodsValue ? ` and FCFA ${goodsValue.toLocaleString()} in goods` : ''}`,
        created_at: createdAt,
      }], { session, ordered: true });

      for (const { product, item } of prepared) {
        const updated = await Product.updateOne(
          { _id: product._id, active: true, tracked: true },
          { $inc: { stock: item.qty } },
          { session }
        );
        if (updated.modifiedCount !== 1) throw httpError(409, `${product.name} is no longer available for stock tracking.`);
        await StockMovement.create([{
          productId: product._id,
          type: 'payment_goods',
          qty: item.qty,
          note: `Received from ${customer.name} as debt payment`,
          refId: String(activity._id),
          created_at: createdAt,
        }], { session, ordered: true });
      }
      return { activity, customerName: customer.name, balance: customer.balance - amountApplied };
    });
    res.status(201).json({ duplicate: false, ...result });
  } catch (error) {
    if (error.code === 11000) {
      const duplicate = await CustomerActivity.findOne({ idempotencyKey: idempotencyKey.trim() });
      if (duplicate) return res.json({ duplicate: true, activity: duplicate });
    }
    throw error;
  }
}));

router.post('/sales', asyncRoute(async (req, res) => {
  const { idempotencyKey, items, customerId, customerName, payments = [], allowOverLimit = false } = req.body;
  const createdAt = parseRecordDate(req.body.createdAt, 'Sale date');
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) throw httpError(400, 'Idempotency key is required.');
  if (!Array.isArray(items) || items.length === 0) throw httpError(400, 'The cart is empty.');
  if (!Array.isArray(payments)) throw httpError(400, 'Payments must be a list.');

  const oldSale = await Sale.findOne({ idempotencyKey: idempotencyKey.trim() });
  if (oldSale) return res.json({ sale: serializeSale(oldSale), duplicate: true });

  const preparedPayments = payments.map((payment) => {
    if (!METHODS.includes(payment.method) || !Number.isSafeInteger(payment.amount) || payment.amount < 1) {
      throw httpError(400, 'Each payment requires a valid method and positive whole-number amount.');
    }
    return { method: payment.method, amount: payment.amount };
  });

  try {
    const result = await withTransaction(async (session) => {
      const ids = items.map((item) => item.productId);
      if (ids.some((id) => !isId(id))) throw httpError(400, 'A cart item has an invalid product ID.');
      const uniqueIds = [...new Set(ids.map(String))];
      const products = await Product.find({ _id: { $in: uniqueIds }, active: true }).session(session);
      const productById = new Map(products.map((product) => [String(product._id), product]));
      if (productById.size !== uniqueIds.length) throw httpError(404, 'One or more products are no longer available.');

      const saleItems = items.map((item) => {
        if (!Number.isSafeInteger(item.qty) || item.qty < 1) throw httpError(400, 'Item quantities must be positive whole numbers.');
        const product = productById.get(String(item.productId));
        const unitPrice = item.unitPrice ?? product.price;
        if (!Number.isSafeInteger(unitPrice) || unitPrice < 1) throw httpError(400, `Invalid selling price for ${product.name}.`);
        return {
          productId: product._id,
          product_name: product.name,
          unit_price: unitPrice,
          unit_cost: product.cost,
          qty: item.qty,
          line_total: unitPrice * item.qty,
        };
      });
      const total = saleItems.reduce((sum, item) => sum + item.line_total, 0);
      const paid = preparedPayments.reduce((sum, payment) => sum + payment.amount, 0);
      if (!Number.isSafeInteger(total) || !Number.isSafeInteger(paid)) throw httpError(400, 'Sale total is too large.');
      if (paid > total) throw httpError(400, 'Payments exceed the sale total.');
      const credit = total - paid;
      let customer = null;

      if (credit > 0) {
        if (!isId(customerId)) throw httpError(400, 'Select a customer to sell on credit.');
        customer = await Customer.findOne({ _id: customerId, active: true }).session(session);
        if (!customer) throw httpError(404, 'Customer not found.');
        if (customer.creditLimit > 0 && customer.balance + credit > customer.creditLimit && !allowOverLimit) {
          throw httpError(409, 'Credit limit exceeded.', 'CREDIT_LIMIT', {
            balance: customer.balance,
            limit: customer.creditLimit,
            credit,
          });
        }
      } else if (customerId && isId(customerId)) {
        customer = await Customer.findOne({ _id: customerId, active: true }).session(session);
      }

      const lowStockAlerts = [];
      const outOfStockAlerts = [];
      for (const [productId, product] of productById) {
        if (!product.tracked) continue;
        const quantity = saleItems
          .filter((item) => String(item.productId) === productId)
          .reduce((sum, item) => sum + item.qty, 0);
        const updated = await Product.updateOne(
          { _id: product._id, active: true, stock: { $gte: quantity } },
          { $inc: { stock: -quantity } },
          { session }
        );
        if (updated.modifiedCount !== 1) throw httpError(409, `Not enough stock for ${product.name}.`);
        const remaining = product.stock - quantity;
        if (product.stock > 0 && remaining <= 0) {
          outOfStockAlerts.push(product.name);
        }
        if (product.lowStockThreshold > 0 && product.stock > product.lowStockThreshold && remaining <= product.lowStockThreshold) {
          lowStockAlerts.push({ name: product.name, unit: product.unit, stock: remaining, threshold: product.lowStockThreshold });
        }
      }

      const stamp = new Date(createdAt).toISOString().slice(0, 10).replace(/-/g, '');
      const receiptNo = `MR-${stamp}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const [created] = await Sale.create([{
        receipt_no: receiptNo,
        customerId: customer?._id ?? null,
        customer_name: customer?.name ?? (typeof customerName === 'string' ? customerName.trim() || null : null),
        items: saleItems,
        total,
        paid_amount: paid,
        credit_amount: credit,
        idempotencyKey: idempotencyKey.trim(),
        created_at: createdAt,
      }], { session, ordered: true });

      if (preparedPayments.length > 0) {
        await Payment.create(preparedPayments.map((payment, index) => ({
          kind: 'sale',
          saleId: created._id,
          customerId: customer?._id ?? null,
          ...payment,
          idempotencyKey: `${idempotencyKey.trim()}:${index}`,
          created_at: createdAt,
        })), { session, ordered: true });
      }
      if (credit > 0) {
        await Customer.updateOne({ _id: customer._id }, { $inc: { balance: credit } }, { session });
        await Ledger.create([{
          customerId: customer._id,
          type: 'credit_sale',
          amount: credit,
          ref_type: 'sale',
          ref_id: String(created._id),
          note: `Credit sale ${receiptNo}`,
          created_at: createdAt,
        }], { session, ordered: true });
      }
      const movements = saleItems
        .filter((item) => productById.get(String(item.productId)).tracked)
        .map((item) => ({
          productId: item.productId,
          type: 'sale',
          qty: -item.qty,
          refId: String(created._id),
          created_at: createdAt,
        }));
      if (movements.length) await StockMovement.create(movements, { session, ordered: true });
      return {
        sale: created,
        lowStockAlerts,
        outOfStockAlerts,
        debtAlert: credit > 0
          ? { customerName: customer.name, credit, balance: customer.balance + credit }
          : null,
      };
    });
    for (const item of result.lowStockAlerts) {
      void notifyAdmin('lowStock', 'Low stock alert', `${item.name} has ${item.stock} ${item.unit || 'units'} remaining (threshold: ${item.threshold}).`);
    }
    if (result.outOfStockAlerts.length) {
      void notifyUrgentAdmin('outOfStock', 'Urgent · product out of stock', `${result.outOfStockAlerts.join(', ')} ${result.outOfStockAlerts.length === 1 ? 'has' : 'have'} run out of stock.`);
    }
    if (result.debtAlert) {
      const { customerName: name, credit, balance } = result.debtAlert;
      void notifyAdmin('creditDebt', 'Customer debt increased', `${name}'s debt increased by FCFA ${credit.toLocaleString()}. Current balance: FCFA ${balance.toLocaleString()}.`);
    } else {
      void notifyAdmin('sales', 'Sale recorded', `Sale ${result.sale.receipt_no} recorded for FCFA ${result.sale.total.toLocaleString()}.`);
    }
    res.status(201).json({ sale: serializeSale(result.sale), duplicate: false });
  } catch (error) {
    if (error.code === 11000) {
      const duplicate = await Sale.findOne({ idempotencyKey: idempotencyKey.trim() });
      if (duplicate) return res.json({ sale: serializeSale(duplicate), duplicate: true });
    }
    throw error;
  }
}));

router.put('/sales/:id/payment', asyncRoute(async (req, res) => {
  const { paidAmount, method, idempotencyKey } = req.body;
  if (!isId(req.params.id)) throw httpError(400, 'Invalid sale ID.');
  if (!Number.isSafeInteger(paidAmount) || paidAmount < 0) throw httpError(400, 'Paid amount must be a non-negative whole number.');
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) throw httpError(400, 'Idempotency key is required.');
  if (paidAmount > 0 && !METHODS.includes(method)) throw httpError(400, 'Choose a valid payment method.');
  const key = idempotencyKey.trim();
  const prior = await SaleAdjustment.findOne({ idempotencyKey: key });
  if (prior) {
    const sale = await Sale.findById(prior.saleId);
    return res.json({ sale: serializeSale(sale), duplicate: true });
  }

  try {
    const result = await withTransaction(async (session) => {
      const current = await Sale.findById(req.params.id).session(session);
      if (!current) throw httpError(404, 'Sale not found.');
      if (current.status !== 'completed') throw httpError(409, 'Cancelled sales cannot be edited.');
      if (paidAmount > current.total) throw httpError(400, 'Paid amount cannot exceed the sale total.');
      const nextCredit = current.total - paidAmount;
      const creditDelta = nextCredit - current.credit_amount;
      let debtAlert = null;

      if (creditDelta !== 0) {
        if (!current.customerId) throw httpError(400, 'A customer account is required to change this sale’s credit.');
        const customer = await Customer.findOne({ _id: current.customerId, active: true }).session(session);
        if (!customer) throw httpError(404, 'Sale customer not found.');
        if (creditDelta > 0 && customer.creditLimit > 0 && customer.balance + creditDelta > customer.creditLimit) {
          throw httpError(409, 'Credit limit exceeded.', 'CREDIT_LIMIT', {
            balance: customer.balance,
            limit: customer.creditLimit,
            credit: creditDelta,
          });
        }
        if (creditDelta < 0 && customer.balance < Math.abs(creditDelta)) {
          throw httpError(409, 'This customer has already repaid part of this credit. The paid amount cannot be increased safely.');
        }
        await Customer.updateOne({ _id: customer._id }, { $inc: { balance: creditDelta } }, { session });
        if (creditDelta > 0) {
          debtAlert = { customerName: customer.name, credit: creditDelta, balance: customer.balance + creditDelta };
        }
        await Ledger.create([{
          customerId: customer._id,
          type: creditDelta > 0 ? 'credit_sale' : 'payment',
          amount: creditDelta,
          ref_type: 'sale_adjustment',
          ref_id: String(current._id),
          note: `Payment adjusted for sale ${current.receipt_no}`,
          created_at: now(),
        }], { session, ordered: true });
      }

      await Payment.updateMany({ saleId: current._id, kind: 'sale', status: 'ok' }, { $set: { status: 'reversed' } }, { session });
      if (paidAmount > 0) {
        await Payment.create([{
          kind: 'sale',
          saleId: current._id,
          customerId: current.customerId,
          method,
          amount: paidAmount,
          reference: 'Sale payment adjustment',
          idempotencyKey: `${key}:payment`,
        }], { session, ordered: true });
      }
      await SaleAdjustment.create([{
        saleId: current._id,
        idempotencyKey: key,
        paidAmount,
        method: paidAmount > 0 ? method : null,
      }], { session, ordered: true });
      current.paid_amount = paidAmount;
      current.credit_amount = nextCredit;
      await current.save({ session });
      return { sale: current, debtAlert };
    });
    if (result.debtAlert) {
      const { customerName: name, credit, balance } = result.debtAlert;
      void notifyAdmin('creditDebt', 'Customer debt increased', `${name}'s debt increased by FCFA ${credit.toLocaleString()}. Current balance: FCFA ${balance.toLocaleString()}.`);
    }
    res.json({ sale: serializeSale(result.sale), duplicate: false });
  } catch (error) {
    if (error.code === 11000) {
      const duplicate = await SaleAdjustment.findOne({ idempotencyKey: key });
      if (duplicate) {
        const existingSale = await Sale.findById(duplicate.saleId);
        return res.json({ sale: serializeSale(existingSale), duplicate: true });
      }
    }
    throw error;
  }
}));

router.put('/sales/:id/date', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid sale ID.');
  const createdAt = parseRecordDate(req.body.createdAt, 'Sale date');
  const sale = await withTransaction(async (session) => {
    const current = await Sale.findById(req.params.id).session(session);
    if (!current) throw httpError(404, 'Sale not found.');
    if (current.status !== 'completed') throw httpError(409, 'Cancelled sales cannot be edited.');
    current.created_at = createdAt;
    await current.save({ session });
    await Payment.updateMany({ saleId: current._id }, { $set: { created_at: createdAt } }, { session });
    await Ledger.updateMany(
      { ref_type: 'sale', ref_id: String(current._id) },
      { $set: { created_at: createdAt } },
      { session }
    );
    await StockMovement.updateMany(
      { refId: String(current._id) },
      { $set: { created_at: createdAt } },
      { session }
    );
    return current;
  });
  res.json({ sale: serializeSale(sale) });
}));

router.get('/sales', asyncRoute(async (req, res) => {
  const created_at = parseRange(req.query);
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit ?? '30', 10) || 30, 1), 100);
  const offset = Number.parseInt(req.query.offset ?? '0', 10);
  if (!Number.isSafeInteger(offset) || offset < 0) throw httpError(400, 'Invalid sales offset.');
  const sales = await Sale.find({ created_at }).sort({ created_at: -1, _id: -1 }).skip(offset).limit(limit).lean();
  res.json({ sales: sales.map(serializeSale) });
}));

router.post('/sales/:id/cancel', asyncRoute(async (req, res) => {
  const { reason } = req.body;
  if (!isId(req.params.id)) throw httpError(400, 'Invalid sale ID.');
  if (typeof reason !== 'string' || !reason.trim()) throw httpError(400, 'A cancellation reason is required.');

  const sale = await withTransaction(async (session) => {
    const current = await Sale.findById(req.params.id).session(session);
    if (!current) throw httpError(404, 'Sale not found.');
    if (current.status !== 'completed') throw httpError(409, 'This sale is already cancelled.');

    for (const item of current.items) {
      const product = await Product.findById(item.productId).session(session);
      if (!product?.tracked) continue;
      await Product.updateOne({ _id: product._id }, { $inc: { stock: item.qty } }, { session });
      await StockMovement.create([{
        productId: product._id,
        type: 'sale_cancel',
        qty: item.qty,
        note: reason.trim(),
        refId: String(current._id),
      }], { session, ordered: true });
    }

    if (current.customerId && current.credit_amount > 0) {
      await Customer.updateOne({ _id: current.customerId }, { $inc: { balance: -current.credit_amount } }, { session });
      await Ledger.create([{
        customerId: current.customerId,
        type: 'reversal',
        amount: -current.credit_amount,
        ref_type: 'sale',
        ref_id: String(current._id),
        note: `Cancelled sale ${current.receipt_no}: ${reason.trim()}`,
      }], { session, ordered: true });
    }
    await Payment.updateMany({ saleId: current._id, status: 'ok' }, { $set: { status: 'reversed' } }, { session });
    current.status = 'cancelled';
    current.cancel_reason = reason.trim();
    await current.save({ session });
    return current;
  });
  res.json({ sale: serializeSale(sale) });
}));


router.delete('/products/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid product ID.');
  const product = await Product.findOne({ _id: req.params.id, active: true });
  if (!product) throw httpError(404, 'Product not found.');
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    if (product.tracked && product.stock > 0) {
      await StockMovement.create([
        {
          productId: product._id,
          type: 'adjust_down',
          qty: -product.stock,
          note: 'Deleted stock',
          refId: req.body?.reason || 'manual deletion',
        },
      ], { session });
      await Product.updateOne(
        { _id: product._id },
        { $set: { stock: 0 } },
        { session }
      );
    }
    product.active = false;
    await product.save({ session });
    await session.commitTransaction();
    res.json({ product: serializeProduct(product) });
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}));

router.post('/expenses', asyncRoute(async (req, res) => {
  const { category, amount, method, note } = req.body;
  const createdAt = parseRecordDate(req.body.createdAt, 'Expense date');
  if (typeof category !== 'string' || !category.trim()) throw httpError(400, 'Expense category is required.');
  if (!Number.isSafeInteger(amount) || amount < 1) throw httpError(400, 'Amount must be a positive whole number.');
  if (!METHODS.includes(method)) throw httpError(400, 'Invalid payment method.');
  const expense = await Expense.create({
    category: category.trim(),
    amount,
    method,
    note: typeof note === 'string' ? note.trim() || null : null,
    created_at: createdAt,
  });
  void notifyAdmin('expenses', 'New expense recorded', `${expense.category}: FCFA ${expense.amount.toLocaleString()} (${expense.method})${expense.note ? `\n${expense.note}` : ''}.`);
  res.status(201).json({ expense: { ...expense.toObject(), id: String(expense._id) } });
}));

router.put('/expenses/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid expense ID.');
  const { category, amount, method, note } = req.body;
  const createdAt = req.body.createdAt === undefined ? null : parseRecordDate(req.body.createdAt, 'Expense date');
  if (typeof category !== 'string' || !category.trim()) throw httpError(400, 'Expense category is required.');
  if (!Number.isSafeInteger(amount) || amount < 1) throw httpError(400, 'Amount must be a positive whole number.');
  if (!METHODS.includes(method)) throw httpError(400, 'Invalid payment method.');

  const expense = await Expense.findById(req.params.id);
  if (!expense) throw httpError(404, 'Expense not found.');
  expense.category = category.trim();
  expense.amount = amount;
  expense.method = method;
  expense.note = typeof note === 'string' ? note.trim() || null : null;
  if (createdAt !== null) expense.created_at = createdAt;
  await expense.save();
  void notifyAdmin('expenses', 'Expense updated', `${expense.category}: FCFA ${expense.amount.toLocaleString()} (${expense.method})${expense.note ? `\n${expense.note}` : ''}.`);
  res.json({ expense: { ...expense.toObject(), id: String(expense._id) } });
}));

router.delete('/expenses/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) throw httpError(400, 'Invalid expense ID.');
  const expense = await Expense.findByIdAndDelete(req.params.id);
  if (!expense) throw httpError(404, 'Expense not found.');
  res.json({ expense: { ...expense.toObject(), id: String(expense._id) } });
}));

router.get('/reports', asyncRoute(async (req, res) => {
  const created_at = parseRange(req.query);
  const [sales, payments, expenses, customers, stockIntakes] = await Promise.all([
    Sale.find({ created_at }).lean(),
    Payment.find({ created_at, status: 'ok' }).lean(),
    Expense.find({ created_at }).lean(),
    Customer.find({ active: true }).select('balance').lean(),
    StockIntake.find({ created_at }).sort({ created_at: -1, _id: -1 })
      .populate('productId', 'name unit').lean(),
  ]);

  const completed = sales.filter((sale) => sale.status === 'completed');
  const salePayments = payments.filter((payment) => payment.kind === 'sale');
  const repayments = payments.filter((payment) => payment.kind === 'repayment');
  const totalSales = completed.reduce((sum, sale) => sum + sale.total, 0);
  const cashFromSales = salePayments
    .filter((payment) => payment.method !== GOODS_METHOD)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const goodsReceived = payments
    .filter((payment) => payment.method === GOODS_METHOD)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const cashCollected = payments
    .filter((payment) => payment.method === 'Cash')
    .reduce((sum, payment) => sum + payment.amount, 0);
  const creditSales = completed.reduce((sum, sale) => sum + sale.credit_amount, 0);
  const debtRecovered = repayments
    .filter((payment) => payment.method !== GOODS_METHOD)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const expenseTotal = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const cashSales = salePayments.filter((payment) => payment.method === 'Cash').reduce((sum, payment) => sum + payment.amount, 0);
  const cashRepayments = repayments.filter((payment) => payment.method === 'Cash').reduce((sum, payment) => sum + payment.amount, 0);
  const cashExpenses = expenses.filter((expense) => expense.method === 'Cash').reduce((sum, expense) => sum + expense.amount, 0);
  const outstandingDebt = customers.reduce((sum, customer) => sum + Math.max(0, customer.balance), 0);

  const methodTotals = new Map();
  for (const payment of payments) {
    const row = methodTotals.get(payment.method) || { method: payment.method, sales: 0, repayments: 0 };
    row[payment.kind === 'sale' ? 'sales' : 'repayments'] += payment.amount;
    methodTotals.set(payment.method, row);
  }
  const productTotals = new Map();
  for (const sale of completed) {
    for (const item of sale.items) {
      const row = productTotals.get(item.product_name) || { name: item.product_name, qty: 0, revenue: 0 };
      row.qty += item.qty;
      row.revenue += item.line_total;
      productTotals.set(item.product_name, row);
    }
  }
  const grossProfitEstimate = completed.reduce(
    (total, sale) => total + sale.items.reduce((subtotal, item) => subtotal + (item.unit_price - item.unit_cost) * item.qty, 0),
    0
  );

  res.json({
    report: {
      salesCount: completed.length,
      totalSales,
      cashFromSales,
      cashCollected,
      goodsReceived,
      creditSales,
      debtRecovered,
      expenses: expenseTotal,
      cashExpenses,
      netCashMovement: cashSales + cashRepayments - cashExpenses,
      grossProfitEstimate,
      outstandingDebt,
      debtorCount: customers.filter((customer) => customer.balance > 0).length,
      expectedCash: cashSales + cashRepayments - cashExpenses,
      byMethod: [...methodTotals.values()],
      topProducts: [...productTotals.values()].sort((a, b) => b.qty - a.qty).slice(0, 10),
      expList: expenses
        .sort((a, b) => b.created_at - a.created_at)
        .map((expense) => ({ ...expense, id: String(expense._id) })),
      stockIntakes: stockIntakes.map((intake) => ({
        id: String(intake._id),
        product_id: intake.productId?._id ? String(intake.productId._id) : String(intake.productId),
        product_name: intake.productId?.name || 'Deleted product',
        unit: intake.productId?.unit || 'unit',
        qty: intake.qty,
        source: intake.source,
        note: intake.note,
        created_at: intake.created_at,
      })),
    },
  });
}));

export default router;
