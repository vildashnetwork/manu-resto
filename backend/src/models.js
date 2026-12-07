import mongoose from 'mongoose';

const { Schema } = mongoose;
const options = { versionKey: false };

const productSchema = new Schema({
  name: { type: String, required: true, trim: true },
  category: { type: String, required: true, default: 'Other' },
  unit: { type: String, required: true, default: 'unit' },
  price: { type: Number, required: true, min: 1 },
  cost: { type: Number, default: 0, min: 0 },
  lowStockThreshold: { type: Number, default: 0, min: 0 },
  barcode: { type: String, default: null, trim: true },
  tracked: { type: Boolean, default: false },
  stock: { type: Number, default: 0, min: 0 },
  imageUrl: { type: String, required: true },
  active: { type: Boolean, default: true },
  created_at: { type: Number, default: Date.now },
}, options);

const customerSchema = new Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, default: null },
  code: { type: String, default: null },
  creditLimit: { type: Number, default: 0, min: 0 },
  balance: { type: Number, default: 0 },
  notes: { type: String, default: null },
  active: { type: Boolean, default: true },
  created_at: { type: Number, default: Date.now },
}, options);

const stockMovementSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  type: { type: String, required: true },
  qty: { type: Number, required: true },
  note: { type: String, default: null },
  refId: { type: String, default: null },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const stockIntakeSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  qty: { type: Number, required: true, min: 1 },
  source: { type: String, enum: ['opening', 'purchase', 'adjustment'], required: true },
  note: { type: String, default: null },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const saleItemSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  product_name: { type: String, required: true },
  unit_price: { type: Number, required: true },
  unit_cost: { type: Number, required: true },
  qty: { type: Number, required: true },
  line_total: { type: Number, required: true },
}, { ...options, _id: false });

const saleSchema = new Schema({
  receipt_no: { type: String, required: true },
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
  customer_name: { type: String, default: null },
  items: { type: [saleItemSchema], required: true },
  total: { type: Number, required: true },
  paid_amount: { type: Number, required: true },
  credit_amount: { type: Number, required: true },
  status: { type: String, enum: ['completed', 'cancelled'], default: 'completed' },
  cancel_reason: { type: String, default: null },
  idempotencyKey: { type: String, required: true, unique: true },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const paymentSchema = new Schema({
  kind: { type: String, enum: ['sale', 'repayment'], required: true },
  saleId: { type: Schema.Types.ObjectId, ref: 'Sale', default: null },
  settlementId: { type: String, default: null, index: true },
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
  method: { type: String, required: true },
  amount: { type: Number, required: true, min: 1 },
  reference: { type: String, default: null },
  status: { type: String, enum: ['ok', 'reversed'], default: 'ok' },
  idempotencyKey: { type: String, required: true, unique: true },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const saleAdjustmentSchema = new Schema({
  saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true, index: true },
  idempotencyKey: { type: String, required: true, unique: true },
  paidAmount: { type: Number, required: true, min: 0 },
  method: { type: String, default: null },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const ledgerSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
  type: { type: String, enum: ['opening', 'credit_sale', 'payment', 'reversal', 'adjustment'], required: true },
  amount: { type: Number, required: true },
  ref_type: { type: String, default: null },
  ref_id: { type: String, default: null },
  note: { type: String, default: null },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const activityItemSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  product_name: { type: String, required: true },
  unit_price: { type: Number, required: true },
  qty: { type: Number, required: true },
  line_total: { type: Number, required: true },
}, { ...options, _id: false });

const customerActivitySchema = new Schema({
  type: { type: String, enum: ['goods_settlement', 'stock_exchange'], required: true },
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
  customer_name: { type: String, default: null },
  cashAmount: { type: Number, default: 0 },
  goodsValue: { type: Number, default: 0 },
  amountApplied: { type: Number, default: 0 },
  incomingItems: { type: [activityItemSchema], default: [] },
  outgoingItems: { type: [activityItemSchema], default: [] },
  idempotencyKey: { type: String, required: true, unique: true },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const notificationSchema = new Schema({
  type: { type: String, required: true },
  subject: { type: String, required: true },
  message: { type: String, required: true },
  htmlContent: { type: String, default: '' },
  recipient: { type: String, required: true },
  status: { type: String, enum: ['sending', 'sent', 'failed'], default: 'sending', index: true },
  error: { type: String, default: null },
  readAt: { type: Number, default: null },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const aiThreadSchema = new Schema({
  title: { type: String, default: 'New chat', trim: true },
  preview: { type: String, default: '' },
  provider: { type: String, enum: ['openrouter', 'deploy', 'google', 'aimlapi', 'groq'], default: 'openrouter' },
  created_at: { type: Number, default: Date.now },
  updated_at: { type: Number, default: Date.now, index: true },
}, options);

const aiMessageSchema = new Schema({
  threadId: { type: Schema.Types.ObjectId, ref: 'AIThread', required: true, index: true },
  role: { type: String, enum: ['user', 'assistant'], required: true },
  content: { type: String, required: true },
  provider: { type: String, enum: ['openrouter', 'deploy', 'google', 'aimlapi', 'groq'], default: 'openrouter' },
  replyTo: { type: Schema.Types.ObjectId, ref: 'AIMessage', default: null },
  sources: { type: [String], default: [] },
  charts: { type: [Schema.Types.Mixed], default: [] },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const expenseSchema = new Schema({
  category: { type: String, required: true },
  amount: { type: Number, required: true, min: 1 },
  method: { type: String, required: true },
  note: { type: String, default: null },
  created_at: { type: Number, default: Date.now, index: true },
}, options);

const settingSchema = new Schema({
  _id: { type: String, default: 'main' },
  adminEmail: { type: String, default: '', trim: true, lowercase: true },
  notifications: {
    lowStock: { type: Boolean, default: true },
    creditDebt: { type: Boolean, default: true },
    expenses: { type: Boolean, default: true },
    dailySummary: { type: Boolean, default: true },
    urgentDebt: { type: Boolean, default: true },
    outOfStock: { type: Boolean, default: true },
    sales: { type: Boolean, default: true },
    stock: { type: Boolean, default: true },
    customerPayments: { type: Boolean, default: true },
    noSales: { type: Boolean, default: true },
  },
  expoPushTokens: { type: [String], default: [] },
  notificationState: {
    urgentDebtLastSentAt: { type: Number, default: 0 },
    outOfStockLastSentAt: { type: Number, default: 0 },
    dailySummaryLastSentKey: { type: String, default: '' },
    businessReminderLastSentAt: { type: Number, default: 0 },
  },
}, options);

export const Product = mongoose.models.Product || mongoose.model('Product', productSchema);
export const Customer = mongoose.models.Customer || mongoose.model('Customer', customerSchema);
export const StockMovement = mongoose.models.StockMovement || mongoose.model('StockMovement', stockMovementSchema);
export const StockIntake = mongoose.models.StockIntake || mongoose.model('StockIntake', stockIntakeSchema);
export const Sale = mongoose.models.Sale || mongoose.model('Sale', saleSchema);
export const Payment = mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
export const SaleAdjustment = mongoose.models.SaleAdjustment || mongoose.model('SaleAdjustment', saleAdjustmentSchema);
export const Ledger = mongoose.models.Ledger || mongoose.model('Ledger', ledgerSchema);
export const CustomerActivity = mongoose.models.CustomerActivity || mongoose.model('CustomerActivity', customerActivitySchema);
export const Notification = mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
export const AIThread = mongoose.models.AIThread || mongoose.model('AIThread', aiThreadSchema);
export const AIMessage = mongoose.models.AIMessage || mongoose.model('AIMessage', aiMessageSchema);
export const Expense = mongoose.models.Expense || mongoose.model('Expense', expenseSchema);
export const Setting = mongoose.models.Setting || mongoose.model('Setting', settingSchema);
