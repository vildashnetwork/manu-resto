import React, { useState } from 'react';
import { ScrollView, View, Text, Alert, Pressable, StyleSheet, Keyboard, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import {
  Hero, Card, Btn, Chip, Field, Row, Section, Segmented, Stat, IconDot, Pill, Money, Empty,
  useLoad, ScreenShimmer, screenStyle, body,
} from '../../src/components/ui';
import KeyboardSheet from '../../src/components/KeyboardSheet';
import DateRangeSheet, { PRESETS, presetFor, rangeLabel, dayEnd } from '../../src/components/DateRangeSheet';
import CalendarPicker, { localDateInput, localDateTimestamp, prettyDate } from '../../src/components/CalendarPicker';
import { getReport, getRecentSales, getAllSales, addExpense, updateExpense, deleteExpense, cancelSale, updateSalePayment, updateSaleDate, getProducts, getCustomers, createSale } from '../../src/api/repo';
import { getReportLogoDataUri, buildSalesReportHtml, buildSaleReceiptHtml, savePdf, printHtml, safeFilePart } from '../../src/reports/salesReportPdf';
import { matchProduct, scanBookPages } from '../../src/api/scanBook';
import { fcfa, num, parseAmount, fmtDateTime, uid } from '../../src/utils';
import { colors, radius, METHODS, METHOD_ICONS, METHOD_COLORS, EXPENSE_CATEGORIES } from '../../src/theme';

const QUICK = ['Today', 'Yesterday', '7 days', '30 days', 'This month', 'Last month'];
const PERIOD_TITLE = {
  Today: 'Daily sales report',
  Yesterday: 'Daily sales report',
  '7 days': 'Weekly sales report',
  '30 days': 'Monthly sales report',
  'This month': 'Monthly sales report',
  'Last month': 'Monthly sales report',
};

function FlowRow({ label, value, sign, color, bold, icon }) {
  return (
    <View style={s.flow}>
      {icon ? <IconDot name={icon} size={30} color={color} bg={color + '1F'} /> : null}
      <Text style={[s.flowLabel, bold && { color: colors.ink, fontWeight: '800' }]}>{label}</Text>
      <Text style={[s.flowVal, { color: color || colors.ink }, bold && { fontSize: 17 }]}>{sign}{num(value)}</Text>
    </View>
  );
}

function Mini({ label, value }) {
  return (
    <View style={s.mini}>
      <Text style={s.miniLabel}>{label}</Text>
      <Money value={value} size={15} color="#fff" />
    </View>
  );
}

function plainText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findCustomer(text, customers) {
  const wanted = plainText(text);
  return customers.find((customer) =>
    plainText(customer.name) === wanted ||
    (customer.code && plainText(customer.code) === wanted)
  );
}

function groupStockIntakes(intakes) {
  const grouped = new Map();
  for (const intake of intakes) {
    const key = intake.product_id || intake.product_name;
    const group = grouped.get(key) || {
      product_id: key,
      product_name: intake.product_name,
      unit: intake.unit,
      qty: 0,
      entries: [],
    };
    group.qty += intake.qty;
    group.entries.push(intake);
    grouped.set(key, group);
  }
  return [...grouped.values()].sort((a, b) => a.product_name.localeCompare(b.product_name));
}

// Validates one sale read from the book against the product list and returns it with its list of issues.
// Scanned fields are checked before any sale is saved.
function checkDraft(sale, products, customers) {
  const issues = [];
  const lines = (sale.lines || []).map((l) => {
    const product = products.find((p) => p.id === l.productId) || matchProduct(l.text, products);
    const qty = Number(l.qty) || 0;
    const unitPrice = Number(l.unitPrice) || 0;
    if (!product) issues.push(`Unknown product: "${l.text || '?'}"`);
    if (!Number.isSafeInteger(qty) || qty <= 0) issues.push(`Bad quantity for ${l.text || 'a line'}`);
    if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) issues.push(`Unit price needs checking for ${l.text || 'a line'}`);
    return { ...l, product, qty, unitPrice };
  });
  const total = lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);
  const paid = Number(sale.paid ?? (sale.paymentStatus === 'paid' ? total : 0)) || 0;
  const customer = customers.find((item) => item.id === sale.customerId) ||
    customers.find((item) =>
      plainText(item.name) === plainText(sale.customerText) ||
      (item.code && plainText(item.code) === plainText(sale.customerText))
    );
  if (!lines.length) issues.push('No product lines');
  if (!Number.isSafeInteger(total)) issues.push('Sale total is too large');
  if (!Number.isSafeInteger(paid) || paid < 0) issues.push('Paid amount needs checking');
  if (paid > total) issues.push('Paid is greater than the total');
  if (paid < total && !customer) issues.push('Credit sale: customer not recognised');
  const paymentStatus = paid >= total ? 'paid' : paid === 0 ? 'notPaid' : 'partial';
  return { ...sale, customerId: customer?.id || '', lines, total, paid, paymentStatus, issues };
}

function TallyQuantity({ value, onChange }) {
  const count = Number(value) || 0;
  const marks = count > 0
    ? `${'||||/'.repeat(Math.floor(count / 5))}${'|'.repeat(count % 5)}`
    : '—';
  return (
    <View style={s.tallyControl}>
      <View style={s.tallyButtons}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Remove one tally"
          disabled={count <= 0}
          onPress={() => onChange(Math.max(0, count - 1))}
          style={[s.tallyButton, count <= 0 && { opacity: 0.35 }]}
        >
          <Ionicons name="remove" size={17} color={colors.forest} />
        </Pressable>
        <Text style={s.tallyValue}>{count}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add one tally"
          onPress={() => onChange(count + 1)}
          style={s.tallyButton}
        >
          <Ionicons name="add" size={17} color={colors.forest} />
        </Pressable>
      </View>
      <Text style={s.tallyMarks} numberOfLines={1}>{marks}</Text>
    </View>
  );
}

export default function Reports() {
  const [range, setRange] = useState(() => { const [a, b] = PRESETS.Today(); return { from: a, to: b }; });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSingleDate, setPickerSingleDate] = useState(false);
  const [d, reload, loading] = useLoad(async () => {
    const from = range.from;
    const to = dayEnd(range.to);
    const [report, sales] = await Promise.all([getReport(from, to), getRecentSales(100, from, to)]);
    return { report, sales };
  }, [range.from, range.to]);

  const [expOpen, setExpOpen] = useState(false);
  const [expCat, setExpCat] = useState('Supplies');
  const [expMethod, setExpMethod] = useState('Cash');
  const [expAmt, setExpAmt] = useState('');
  const [expNote, setExpNote] = useState('');
  const [expDate, setExpDate] = useState(localDateInput());
  const [expCalOpen, setExpCalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [cancelId, setCancelId] = useState(null);
  const [reason, setReason] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('All');
  const [editingSale, setEditingSale] = useState(null);
  const [editingSaleDate, setEditingSaleDate] = useState(null);
  const [paidInput, setPaidInput] = useState('');
  const [saleDate, setSaleDate] = useState(localDateInput());
  const [saleCalOpen, setSaleCalOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualLoading, setManualLoading] = useState(false);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualProducts, setManualProducts] = useState([]);
  const [manualCustomers, setManualCustomers] = useState([]);
  const [manualSearch, setManualSearch] = useState('');
  const [manualCustomerSearch, setManualCustomerSearch] = useState('');
  const [manualCategory, setManualCategory] = useState('All');
  const [manualCart, setManualCart] = useState({});
  const [manualCustomerId, setManualCustomerId] = useState('');
  const [manualPaid, setManualPaid] = useState('0');
  const [manualMethod, setManualMethod] = useState('Cash');
  const [manualDate, setManualDate] = useState(localDateInput());
  const [manualCalOpen, setManualCalOpen] = useState(false);
  const [receiptBusyId, setReceiptBusyId] = useState(null);

  // Scan the paper sales book
  const [scanOpen, setScanOpen] = useState(false);
  const [scanPages, setScanPages] = useState([]); // [{ uri }]
  const [scanBusy, setScanBusy] = useState(false);
  const [drafts, setDrafts] = useState(null); // null = still capturing pages, array = review step
  const [scanSaving, setScanSaving] = useState(false);
  const [addingProductTo, setAddingProductTo] = useState(null);
  const [productLookup, setProductLookup] = useState('');

  const activeKey = presetFor(range.from, range.to);
  const periodTitle = PERIOD_TITLE[activeKey] || 'Sales report';

  async function exportReport(share = false) {
    const report = d?.report;
    if (!report || loading || exporting) return;
    setExporting(true);
    try {
      const label = rangeLabel(range.from, range.to);
      // fetch the full list of sales for the period (the screen only loads the latest 100)
      const [logoUri, allSales] = await Promise.all([
        getReportLogoDataUri(),
        getAllSales(range.from, dayEnd(range.to)),
      ]);
      const html = buildSalesReportHtml({
        logoUri, title: periodTitle, periodLabel: label, report, sales: allSales,
      });
      const fileName = `${safeFilePart(`Manus Resto - ${periodTitle} - ${label}`, 'sales-report')}.pdf`;
      await savePdf({ html, fileName, share });
    } catch (e) {
      Alert.alert(share ? 'Cannot share report' : 'Cannot download report', e.message || String(e));
    } finally {
      setExporting(false);
    }
  }

  async function saveExpense() {
    if (busy) return;
    const createdAt = localDateTimestamp(expDate);
    if (createdAt === null || createdAt > Date.now()) {
      Alert.alert('Invalid expense date', 'Pick a valid date that is not in the future.');
      return;
    }
    Keyboard.dismiss();
    setBusy(true);
    try {
      const expense = { category: expCat, amount: parseAmount(expAmt), method: expMethod, note: expNote, createdAt };
      if (editingExpense) await updateExpense(editingExpense.id, expense);
      else await addExpense(expense);
      setExpAmt(''); setExpNote(''); setExpOpen(false); setEditingExpense(null); setExpCalOpen(false); reload();
    } catch (e) { Alert.alert(editingExpense ? 'Cannot update expense' : 'Cannot save expense', e.message); } finally { setBusy(false); }
  }

  function editExpense(expense) {
    setEditingExpense(expense);
    setExpCat(expense.category);
    setExpMethod(expense.method);
    setExpAmt(String(expense.amount));
    setExpNote(expense.note || '');
    setExpDate(localDateInput(new Date(expense.created_at)));
    setExpCalOpen(false);
    setExpOpen(true);
  }

  function confirmDeleteExpense(expense) {
    Alert.alert('Delete expense?', `Delete the ${expense.category} expense of ${fcfa(expense.amount)}?`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await deleteExpense(expense.id);
            reload();
          } catch (e) {
            Alert.alert('Cannot delete expense', e.message);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  function closeExpenseEditor() {
    if (busy) return;
    setExpOpen(false);
    setEditingExpense(null);
    setExpCalOpen(false);
  }

  async function doCancel() {
    if (busy) return;
    Keyboard.dismiss();
    setBusy(true);
    try {
      await cancelSale(cancelId, reason);
      setCancelId(null); setReason(''); reload();
    } catch (e) { Alert.alert('Cannot cancel sale', e.message); } finally { setBusy(false); }
  }

  async function saveSalePayment() {
    if (!editingSale || busy) return;
    const paidAmount = parseAmount(paidInput);
    if (paidAmount > editingSale.total) {
      Alert.alert('Invalid amount', 'The paid amount cannot be greater than the sale total.');
      return;
    }
    Keyboard.dismiss();
    setBusy(true);
    try {
      await updateSalePayment(editingSale.id, {
        paidAmount, method: paymentMethod,
        idempotencyKey: `report-edit-${editingSale.id}-${Date.now()}`,
      });
      setEditingSale(null);
      reload();
    } catch (e) {
      Alert.alert('Cannot update sale payment', e.message);
    } finally { setBusy(false); }
  }

  // scan = true opens the "Scan book" sheet, otherwise the typed manual-sale form.
  async function openManualSale(scan = false) {
    if (manualLoading) return;
    setManualLoading(true);
    try {
      const [products, customers] = await Promise.all([getProducts(), getCustomers()]);
      setManualProducts(products);
      setManualCustomers(customers);
      setManualDate(localDateInput());
      setManualCalOpen(false);
      if (scan) {
        setScanPages([]);
        setDrafts(null);
        setScanOpen(true);
      } else {
        setManualOpen(true);
      }
    } catch (e) {
      Alert.alert('Cannot open manual sale', e.message);
    } finally {
      setManualLoading(false);
    }
  }

  const manualLines = manualProducts.filter((product) => manualCart[product.id] > 0).map((product) => ({
    ...product,
    qty: manualCart[product.id],
  }));
  const manualTotal = manualLines.reduce((sum, item) => sum + item.price * item.qty, 0);
  const shownManualProducts = manualProducts.filter((product) =>
    (manualCategory === 'All' || product.category === manualCategory) &&
    (product.name + ' ' + (product.barcode || '')).toLowerCase().includes(manualSearch.trim().toLowerCase())
  );
  const shownManualCustomers = manualCustomers.filter((customer) =>
    (customer.name + ' ' + (customer.phone || '') + ' ' + (customer.code || '')).toLowerCase().includes(manualCustomerSearch.trim().toLowerCase())
  );
  const selectedManualCustomer = manualCustomers.find((customer) => customer.id === manualCustomerId);

  const todayInput = localDateInput();
  const yesterdayInput = (() => { const y = new Date(); y.setDate(y.getDate() - 1); return localDateInput(y); })();

  function changeManualQty(productId, delta) {
    setManualCart((current) => ({ ...current, [productId]: Math.max(0, (current[productId] || 0) + delta) }));
  }

  async function saveManualSale(allowOverLimit = false) {
    if (manualSaving) return;
    if (!manualLines.length) {
      Alert.alert('No products selected', 'Add at least one product to this sale.');
      return;
    }
    const paidAmount = parseAmount(manualPaid);
    if (paidAmount > manualTotal) {
      Alert.alert('Invalid amount', 'The amount paid cannot be greater than the sale total.');
      return;
    }
    if (paidAmount < manualTotal && !manualCustomerId) {
      Alert.alert('Select a customer', 'A customer is required when the sale has an unpaid balance.');
      return;
    }
    const createdAt = localDateTimestamp(manualDate);
    if (createdAt === null || createdAt > Date.now()) {
      Alert.alert('Invalid sale date', 'Pick a valid date that is not in the future.');
      return;
    }

    Keyboard.dismiss();
    setManualSaving(true);
    try {
      await createSale({
        idempotencyKey: uid(),
        items: manualLines.map((item) => ({
          productId: item.id,
          name: item.name,
          unitPrice: item.price,
          unitCost: item.cost,
          qty: item.qty,
          tracked: !!item.tracked,
        })),
        customerId: manualCustomerId || null,
        payments: paidAmount > 0 ? [{ method: manualMethod, amount: paidAmount }] : [],
        createdAt,
        allowOverLimit,
      });
      setManualOpen(false);
      setManualCart({});
      setManualCustomerId('');
      setManualPaid('0');
      setManualMethod('Cash');
      setManualDate(localDateInput());
      setManualCalOpen(false);
      setManualSearch('');
      setManualCustomerSearch('');
      setRange({ from: createdAt, to: createdAt });
    } catch (e) {
      if (e.code === 'CREDIT_LIMIT') {
        const { balance, limit, credit } = e.details;
        Alert.alert(
          'Credit limit exceeded',
          `Current debt ${fcfa(balance)} + this sale on credit ${fcfa(credit)} exceeds the limit of ${fcfa(limit)}.`,
          [{ text: 'Cancel', style: 'cancel' }, { text: 'Authorize', onPress: () => saveManualSale(true) }]
        );
      } else {
        Alert.alert('Cannot record manual sale', e.message);
      }
    } finally {
      setManualSaving(false);
    }
  }

  // ---- Scan the paper sales book ----
  async function addPages(fromCamera) {
    const perm = fromCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Allow access to the camera or photos to scan the book.');
      return;
    }
    const opts = {
      quality: 1,
      mediaTypes: ['images'],
      allowsMultipleSelection: !fromCamera,
      ...(fromCamera ? { allowsEditing: false, exif: true } : {}),
    };
    const res = fromCamera
      ? await ImagePicker.launchCameraAsync(opts)
      : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled) return;
    try {
      const added = await Promise.all(
        res.assets.map((a) => ({ uri: a.uri }))
      );
      setScanPages((p) => [...p, ...added]);
    } catch (e) {
      Alert.alert('Cannot add page', e.message || String(e));
    }
  }

  async function runScan() {
    if (!scanPages.length || scanBusy) return;
    setScanBusy(true);
    try {
      const sales = await scanBookPages({
        pages: scanPages.map((p) => p.uri),
        products: manualProducts,
        customers: manualCustomers,
        methods: METHODS,
      });
      if (!sales.length) {
        Alert.alert('Nothing found', 'No sales could be read. Retake the photos flat, in good light, with the whole page visible.');
        return;
      }
      setDrafts(sales.map((x, i) => ({
        ...checkDraft(x, manualProducts, manualCustomers),
        key: `d${i}`,
        idempotencyKey: uid(),
        include: true,
      })));
    } catch (e) {
      Alert.alert('Cannot read the book', e.message || String(e));
    } finally {
      setScanBusy(false);
    }
  }

  function toggleDraft(key) {
    setDrafts((ds) => ds.map((x) => (x.key === key ? { ...x, include: !x.include } : x)));
  }

  function updateDraft(key, update) {
    setDrafts((current) => current.map((sale) => {
      if (sale.key !== key) return sale;
      const merged = { ...sale, ...update };
      let next = checkDraft(merged, manualProducts, manualCustomers);
      if (update.paymentStatus === 'paid') {
        next = checkDraft({ ...merged, paid: next.total }, manualProducts, manualCustomers);
      } else if (update.paymentStatus === 'notPaid') {
        next = checkDraft({ ...merged, paid: 0 }, manualProducts, manualCustomers);
      } else if (update.paymentStatus === undefined && update.paid === undefined && sale.paymentStatus === 'paid') {
        next = checkDraft({ ...merged, paid: next.total }, manualProducts, manualCustomers);
      }
      return { ...next, key: sale.key, idempotencyKey: sale.idempotencyKey, include: sale.include };
    }));
  }

  function updateDraftLine(key, lineIndex, update) {
    const sale = drafts?.find((item) => item.key === key);
    if (!sale) return;
    updateDraft(key, {
      lines: sale.lines.map((line, index) => index === lineIndex ? { ...line, ...update } : line),
    });
  }

  function addDraftProduct(key, product) {
    const sale = drafts?.find((item) => item.key === key);
    if (!sale) return;
    updateDraft(key, {
      lines: [...sale.lines, {
        productId: product.id,
        text: product.name,
        qty: 1,
        unitPrice: Number(product.price) || 0,
      }],
    });
    setProductLookup('');
    setAddingProductTo(null);
  }

  function cancelScan() {
    if (scanSaving) return;
    setScanOpen(false);
    setScanPages([]);
    setDrafts(null);
  }

  async function saveScanned() {
    const createdAt = localDateTimestamp(manualDate);
    if (createdAt === null || createdAt > Date.now()) {
      Alert.alert('Invalid sale date', 'Pick a valid date that is not in the future.');
      return;
    }
    const todo = (drafts || []).filter((x) => x.include && x.issues.length === 0);
    if (!todo.length || scanSaving) return;
    if (stockShortages.length > 0) {
      Alert.alert('Insufficient stock', 'Correct quantities or skip sales before saving.');
      return;
    }

    Keyboard.dismiss();
    setScanSaving(true);
    const saved = new Set();
    const failed = [];
    for (const x of todo) {
      try {
        await createSale({
          idempotencyKey: x.idempotencyKey,
          items: x.lines.map((l) => ({
            productId: l.product.id,
            name: l.product.name,
            unitPrice: l.unitPrice,
            unitCost: l.product.cost,
            qty: l.qty,
            tracked: !!l.product.tracked,
          })),
          customerId: x.customerId || null,
          customerName: x.customerText || 'Cust',
          payments: x.paid > 0 ? [{ method: METHODS.includes(x.method) ? x.method : 'Cash', amount: x.paid }] : [],
          createdAt,
          allowOverLimit: false,
        });
        saved.add(x.key);
      } catch (e) {
        failed.push(`Sale ${x.ref || ''}: ${e.code === 'CREDIT_LIMIT' ? 'customer credit limit exceeded' : e.message}`);
      }
    }
    setScanSaving(false);

    // Saved sales leave the list so they can never be saved twice.
    const remaining = (drafts || []).filter((x) => !saved.has(x.key));
    setDrafts(remaining);
    if (saved.size) {
      setRange({ from: createdAt, to: createdAt });
      reload();
    }
    if (failed.length) {
      Alert.alert(`${saved.size} saved, ${failed.length} failed`, failed.join('\n'));
    } else if (remaining.every((x) => x.issues.length === 0 && !x.include) || remaining.length === 0) {
      setScanOpen(false);
      setScanPages([]);
      setDrafts(null);
      Alert.alert('Done', `${saved.size} sale(s) recorded.`);
    } else {
      Alert.alert('Saved', `${saved.size} sale(s) recorded. The rest need checking: record them with “Type it”.`);
    }
  }

  async function exportSaleReceipt(sale, action) {
    if (receiptBusyId) return;
    setReceiptBusyId(sale.id);
    try {
      const logoUri = await getReportLogoDataUri();
      const html = buildSaleReceiptHtml({ logoUri, sale });
      if (action === 'print') {
        await printHtml(html);
      } else {
        const fileName = `${safeFilePart(`${sale.receipt_no || 'receipt'} - ${sale.customer_name || 'customer'}`, 'receipt')}.pdf`;
        await savePdf({ html, fileName, share: action === 'share' });
      }
    } catch (e) {
      Alert.alert(`Cannot ${action} receipt`, e.message || String(e));
    } finally {
      setReceiptBusyId(null);
    }
  }

  const quick = (key) => { const [a, b] = PRESETS[key](); setRange({ from: a, to: b }); };
  const openRangePicker = (singleDate) => {
    setPickerSingleDate(singleDate);
    setPickerOpen(true);
  };
  const openSaleEditor = (sale) => {
    setEditingSale(sale);
    setPaidInput(String(sale.paid_amount || 0));
    setPaymentMethod('Cash');
  };
  const openSaleDateEditor = (sale) => {
    setEditingSaleDate(sale);
    setSaleDate(localDateInput(new Date(sale.created_at)));
    setSaleCalOpen(false);
  };
  async function saveSaleDate() {
    if (!editingSaleDate || busy) return;
    const createdAt = localDateTimestamp(saleDate);
    if (createdAt === null || createdAt > Date.now()) {
      Alert.alert('Invalid sale date', 'Pick a valid date that is not in the future.');
      return;
    }
    setBusy(true);
    try {
      await updateSaleDate(editingSaleDate.id, createdAt);
      setEditingSaleDate(null);
      setSaleCalOpen(false);
      reload();
    } catch (e) {
      Alert.alert('Cannot update sale date', e.message);
    } finally {
      setBusy(false);
    }
  }

  const r = d?.report;
  const visibleSales = (d?.sales ?? []).filter((x) =>
    paymentFilter === 'All' ||
    (x.status === 'completed' && (paymentFilter === 'Paid' ? x.credit_amount === 0 : x.credit_amount > 0))
  );
  const maxMethod = Math.max(1, ...(r?.byMethod ?? []).map((m) => m.sales + m.repayments));
  const maxProduct = Math.max(1, ...(r?.topProducts ?? []).map((p) => p.qty));
  const stockIntakeGroups = groupStockIntakes(r?.stockIntakes ?? []);
  const paidShare = r && r.totalSales > 0 ? Math.round(((r.totalSales - r.creditSales) / r.totalSales) * 100) : 0;

  const readyCount = (drafts ?? []).filter((x) => x.include && x.issues.length === 0).length;
  const checkCount = (drafts ?? []).filter((x) => x.issues.length > 0).length;
  const readyDrafts = (drafts ?? []).filter((x) => x.include && x.issues.length === 0);
  const scanTotal = readyDrafts.reduce((sum, sale) => sum + sale.total, 0);
  const scanPaid = readyDrafts.reduce((sum, sale) => sum + sale.paid, 0);
  const scanStock = Object.values(readyDrafts.flatMap((sale) => sale.lines)
    .filter((line) => line.product?.tracked)
    .reduce((stock, line) => {
      const current = stock[line.product.id] || { product: line.product, qty: 0 };
      current.qty += line.qty;
      stock[line.product.id] = current;
      return stock;
    }, {}));
  const stockShortages = scanStock.filter(({ product, qty }) => Number(product.stock || 0) < qty);

  if (loading && !d) return <ScreenShimmer variant="reports" />;

  return (
    <ScrollView style={screenStyle} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <Hero eyebrow="Business summary" title="Reports">
        <Pressable onPress={() => openRangePicker(false)} style={({ pressed }) => [s.rangeBtn, { opacity: pressed ? 0.85 : 1 }]}>
          <Ionicons name="calendar" size={18} color={colors.gold} />
          <Text style={s.rangeText} numberOfLines={1}>{rangeLabel(range.from, range.to)}</Text>
          <Text style={s.rangeChange}>Change</Text>
          <Ionicons name="chevron-down" size={16} color="#fff" />
        </Pressable>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12, marginHorizontal: -18 }} contentContainerStyle={{ paddingHorizontal: 18 }}>
          {QUICK.map((k) => (
            <Pressable key={k} onPress={() => quick(k)} style={[s.qChip, activeKey === k && s.qChipActive]}>
              <Text style={[s.qText, activeKey === k && { color: colors.forestDark }]}>{k}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => openRangePicker(false)} style={[s.qChip, !activeKey && range.from !== range.to && s.qChipActive]}>
            <Ionicons name="options-outline" size={14} color={!activeKey && range.from !== range.to ? colors.forestDark : '#fff'} style={{ marginRight: 5 }} />
            <Text style={[s.qText, !activeKey && range.from !== range.to && { color: colors.forestDark }]}>Custom range</Text>
          </Pressable>
          <Pressable onPress={() => openRangePicker(true)} style={[s.qChip, !activeKey && range.from === range.to && s.qChipActive]}>
            <Ionicons name="calendar-outline" size={14} color={!activeKey && range.from === range.to ? colors.forestDark : '#fff'} style={{ marginRight: 5 }} />
            <Text style={[s.qText, !activeKey && range.from === range.to && { color: colors.forestDark }]}>Pick a day</Text>
          </Pressable>
        </ScrollView>

        {r ? (
          <>
            <Text style={s.heroLabel}>Total sales · {r.salesCount} {r.salesCount === 1 ? 'sale' : 'sales'}</Text>
            <Money value={r.totalSales} size={38} color="#fff" style={{ marginTop: 2 }} />
            <View style={s.miniRow}>
              <Mini label="Cash collected" value={r.cashCollected ?? r.cashFromSales} />
              <Mini label="Goods received" value={r.goodsReceived || 0} />
              <Mini label="On credit" value={r.creditSales} />
            </View>
          </>
        ) : null}
      </Hero>

      {!r ? <View style={{ height: 200 }} /> : (
        <View style={body}>
          <Card style={{ marginBottom: 14 }}>
            <Text style={s.pdfTitle}>Sales entered after the fact?</Text>
            <Text style={s.pdfSub}>Scan the pages of your sales book, or record a sale by hand for a selected day.</Text>
            <View style={s.pdfActions}>
              <Btn
                small
                variant="gold"
                icon="scan-outline"
                title={manualLoading ? 'Loading…' : 'Scan book pages'}
                onPress={() => openManualSale(true)}
                disabled={manualLoading}
                style={{ flex: 1 }}
              />
              <Btn
                small
                variant="soft"
                icon="add-circle-outline"
                title="Type it"
                onPress={() => openManualSale(false)}
                disabled={manualLoading}
                style={{ flex: 1 }}
              />
            </View>
          </Card>

          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <IconDot name="document-text-outline" size={38} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={s.pdfTitle}>{periodTitle} · PDF</Text>
                <Text style={s.pdfSub} numberOfLines={2}>{rangeLabel(range.from, range.to)}</Text>
              </View>
            </View>
            <View style={s.pdfActions}>
              <Btn small variant="gold" icon="download-outline" title={exporting ? 'Preparing…' : 'Download PDF'} style={{ flex: 1 }} onPress={() => exportReport(false)} disabled={exporting || loading} />
              <Btn small variant="soft" icon="share-social-outline" title="Share" style={{ flex: 1 }} onPress={() => exportReport(true)} disabled={exporting || loading} />
            </View>
            <Text style={s.fine}>Pick Today for a daily report, 7 days for weekly, This month for monthly, or any custom dates.</Text>
          </Card>

          <Card style={{ marginTop: 14 }}>
            <Text style={s.cap}>How sales were paid</Text>
            <View style={s.split}>
              {r.totalSales > 0 ? (
                <>
                  <View style={[s.splitPaid, { flex: Math.max(paidShare, 0.0001) }]} />
                  <View style={[s.splitCredit, { flex: Math.max(100 - paidShare, 0.0001) }]} />
                </>
              ) : null}
            </View>
            <View style={s.legend}>
              <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: colors.ok }]} /><Text style={s.legendText}>Paid now {paidShare}%</Text></View>
              <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: colors.warn }]} /><Text style={s.legendText}>On credit {r.totalSales > 0 ? 100 - paidShare : 0}%</Text></View>
            </View>
          </Card>

          <Card style={{ marginTop: 14 }}>
            <Text style={s.cap}>Cash flow · FCFA</Text>
            <FlowRow icon="arrow-down" label="Collected from these sales" value={r.cashFromSales} sign="+" color={colors.ok} />
            <FlowRow icon="refresh" label="Debt recovered (old credit)" value={r.debtRecovered} sign="+" color={colors.ok} />
            <FlowRow icon="cube-outline" label="Goods received as payment · not cash" value={r.goodsReceived || 0} sign="+" color={colors.forestMid} />
            <FlowRow icon="arrow-up" label="Expenses paid" value={r.expenses} sign="−" color={colors.danger} />
            <View style={s.flowDivider} />
            <View style={s.netRow}>
              <Text style={s.netLabel}>Net cash movement</Text>
              <Text style={[s.netVal, { color: r.netCashMovement < 0 ? colors.danger : colors.forest }]}>{r.netCashMovement < 0 ? '−' : ''}{num(Math.abs(r.netCashMovement))}</Text>
            </View>
            <Text style={s.fine}>Cash movement is not profit. Opening cash and withdrawals are not included.</Text>
          </Card>

          <View style={s.grid}>
            <Stat icon="trending-up-outline" label="Gross profit (est.)" value={r.grossProfitEstimate} tone={colors.ok} />
            <Stat icon="alert-circle-outline" label={`Owed to you · ${r.debtorCount}`} value={r.outstandingDebt} tone={colors.danger} />
          </View>

          <Section title="By payment method">
            <Card>
              {r.byMethod.length === 0 && <Empty icon="wallet-outline" title="No payments in this period" />}
              {r.byMethod.map((m) => {
                const t = m.sales + m.repayments;
                const c = METHOD_COLORS[m.method] || colors.forest;
                return (
                  <View key={m.method} style={{ marginBottom: 16 }}>
                    <View style={s.methodHead}>
                      <IconDot name={METHOD_ICONS[m.method] || 'wallet-outline'} size={32} color={c} bg={c + '22'} />
                      <Text style={s.methodName}>{m.method}</Text>
                      <Text style={s.methodTotal}>{fcfa(t)}</Text>
                    </View>
                    <View style={s.track}><View style={[s.fill, { width: `${(t / maxMethod) * 100}%`, backgroundColor: c }]} /></View>
                    <Text style={s.methodSub}>Sales {fcfa(m.sales)} · Repayments {fcfa(m.repayments)}</Text>
                  </View>
                );
              })}
              <View style={s.note}>
                <Ionicons name="information-circle-outline" size={18} color={colors.forestMid} />
                <Text style={s.noteText}>
                  Expected cash from movements: <Text style={{ color: colors.ink, fontWeight: '800' }}>{fcfa(r.expectedCash)}</Text>. Add opening cash, then compare with the cash counted.
                </Text>
              </View>
            </Card>
          </Section>

          <Section title="Best sellers">
            <Card>
              {r.topProducts.length === 0 && <Empty icon="podium-outline" title="No sales in this period" />}
              {r.topProducts.map((p, i) => (
                <View key={p.name} style={{ marginBottom: i === r.topProducts.length - 1 ? 0 : 16 }}>
                  <View style={s.methodHead}>
                    <View style={s.rank}><Text style={s.rankText}>{i + 1}</Text></View>
                    <Text style={s.methodName} numberOfLines={1}>{p.name}</Text>
                    <Text style={s.methodTotal}>{p.qty} sold</Text>
                  </View>
                  <View style={s.track}><View style={[s.fill, { width: `${(p.qty / maxProduct) * 100}%`, backgroundColor: colors.gold }]} /></View>
                  <Text style={s.methodSub}>{fcfa(p.revenue)}</Text>
                </View>
              ))}
            </Card>
          </Section>

          <Section title="Stock received">
            <Card>
              <Text style={s.fine}>Reference only · stock additions do not change sales, cash, or revenue.</Text>
              {stockIntakeGroups.length === 0 ? (
                <Empty icon="cube-outline" title="No stock added in this period" hint="Purchases and opening quantities will appear here." />
              ) : stockIntakeGroups.map((group) => (
                <View key={group.product_id} style={s.stockIntakeGroup}>
                  <View style={s.stockIntakeHeading}>
                    <IconDot name="cube-outline" size={34} color={colors.forest} bg={colors.forestTint} />
                    <View style={{ flex: 1, marginLeft: 10 }}>
                      <Text style={s.stockIntakeName}>{group.product_name}</Text>
                      <Text style={s.stockIntakeSub}>{group.entries.length} {group.entries.length === 1 ? 'addition' : 'additions'} in this period</Text>
                    </View>
                    <Text style={s.stockIntakeTotal}>+{num(group.qty)} {group.unit}</Text>
                  </View>
                  {group.entries.map((entry) => (
                    <View key={entry.id} style={s.stockIntakeEntry}>
                      <Text style={s.stockIntakeEntryDate}>{fmtDateTime(entry.created_at)}</Text>
                      <Text style={s.stockIntakeEntryQty}>+{num(entry.qty)} {group.unit}</Text>
                      <Text style={s.stockIntakeEntrySource}>
                        {entry.source === 'opening' ? 'Opening stock' : entry.source === 'purchase' ? 'Purchase' : 'Stock adjustment'}
                        {entry.note && entry.source !== 'opening' ? ` · ${entry.note}` : ''}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </Card>
          </Section>

          <Section title="Expenses" action="+ Add expense" onAction={() => {
            setEditingExpense(null);
            setExpCat('Supplies');
            setExpMethod('Cash');
            setExpAmt('');
            setExpNote('');
            setExpDate(localDateInput());
            setExpCalOpen(false);
            setExpOpen(true);
          }}>
            <Card style={{ paddingVertical: 4 }}>
              {r.expList.length === 0 && <Empty icon="receipt-outline" title="No expenses in this period" />}
              {r.expList.map((e, i) => (
                <View key={e.id} style={[s.expenseRow, i < r.expList.length - 1 && s.expenseDivider]}>
                  <IconDot name="arrow-up" color={colors.danger} bg={colors.dangerTint} />
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <Text style={s.expenseName}>{e.category}</Text>
                    <Text style={s.expenseSub}>{fmtDateTime(e.created_at)} · {e.method}{e.note ? ` · ${e.note}` : ''}</Text>
                  </View>
                  <View style={s.expenseActions}>
                    <Text style={s.expenseAmount}>−{fcfa(e.amount)}</Text>
                    <View style={{ flexDirection: 'row', gap: 5 }}>
                      <Pressable
                        onPress={() => editExpense(e)}
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${e.category} expense`}
                        hitSlop={8}
                        style={s.expenseEdit}
                      >
                        <Ionicons name="create-outline" size={17} color={colors.forest} />
                        <Text style={s.expenseEditText}>Edit</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => confirmDeleteExpense(e)}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${e.category} expense`}
                        hitSlop={8}
                        style={[s.expenseEdit, { backgroundColor: colors.dangerTint }]}
                      >
                        <Ionicons name="trash-outline" size={17} color={colors.danger} />
                        <Text style={[s.expenseEditText, { color: colors.danger }]}>Delete</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              ))}
            </Card>
          </Section>

          <Section title="Sales history">
            <View style={{ marginBottom: 12 }}>
              <Segmented options={['All', 'Paid', 'Unpaid']} value={paymentFilter} onChange={setPaymentFilter} />
            </View>
            {visibleSales.length === 0 && <Card><Empty icon="cart-outline" title="No sales match these filters" /></Card>}
            {visibleSales.map((x) => {
              const cancelled = x.status === 'cancelled';
              return (
                <Card key={x.id} style={{ marginBottom: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.saleNo}>{x.receipt_no}</Text>
                      <Text style={s.saleSub}>{fmtDateTime(x.created_at)}{x.customer_name ? ` · ${x.customer_name}` : ' · Walk-in'}</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={[s.saleTotal, cancelled && { color: colors.muted, textDecorationLine: 'line-through' }]}>{fcfa(x.total)}</Text>
                      <View style={{ marginTop: 4 }}>
                        <Pill label={cancelled ? 'Cancelled' : x.credit_amount > 0 ? `Unpaid ${num(x.credit_amount)}` : 'Paid'} tone={cancelled ? 'neutral' : x.credit_amount > 0 ? 'warn' : 'ok'} />
                      </View>
                    </View>
                  </View>
                  {x.cancel_reason ? <Text style={[s.saleSub, { marginTop: 6 }]}>Reason: {x.cancel_reason}</Text> : null}
                  {!cancelled && (
                    <>
                      <View style={s.saleActions}>
                        <Btn small variant="soft" icon="cash-outline" title="Edit paid" style={{ flex: 1 }}
                          onPress={() => openSaleEditor(x)} />
                        <Btn small variant="soft" icon="calendar-outline" title="Edit date" style={{ flex: 1 }}
                          onPress={() => openSaleDateEditor(x)} />
                        <Btn small variant="dangerSoft" icon="close-circle-outline" title="Cancel" style={{ flex: 1 }} onPress={() => setCancelId(x.id)} />
                      </View>
                      <View style={s.receiptActions}>
                        <Btn small variant="soft" icon="print-outline" title="Print" style={{ flex: 1 }}
                          onPress={() => exportSaleReceipt(x, 'print')} disabled={receiptBusyId === x.id} />
                        <Btn small variant="soft" icon="download-outline" title="Download" style={{ flex: 1 }}
                          onPress={() => exportSaleReceipt(x, 'download')} disabled={receiptBusyId === x.id} />
                        <Btn small variant="soft" icon="share-social-outline" title="Share" style={{ flex: 1 }}
                          onPress={() => exportSaleReceipt(x, 'share')} disabled={receiptBusyId === x.id} />
                      </View>
                    </>
                  )}
                </Card>
              );
            })}
          </Section>
        </View>
      )}

      <DateRangeSheet
        visible={pickerOpen}
        from={range.from}
        to={range.to}
        singleDate={pickerSingleDate}
        onClose={() => setPickerOpen(false)}
        onApply={(a, b) => {
          setRange({ from: a, to: pickerSingleDate ? a : b });
          setPickerOpen(false);
          setPickerSingleDate(false);
        }}
      />

      {/* ---------- Scan the sales book ---------- */}
      <KeyboardSheet visible={scanOpen} title="Scan sales book" onClose={cancelScan} tall>
        <Text style={s.cap}>Sales were made on</Text>
        <Text style={s.manualHint}>For this grid, put each customer code above their items, or write “Cust” for customers not in the system. The app matches product names from your catalog. Review the OCR results before saving.</Text>
        <View style={s.dateQuickRow}>
          <Chip
            label="Today"
            active={manualDate === todayInput}
            onPress={() => { setManualDate(todayInput); setManualCalOpen(false); }}
          />
          <Chip
            label="Yesterday"
            active={manualDate === yesterdayInput}
            onPress={() => { setManualDate(yesterdayInput); setManualCalOpen(false); }}
          />
        </View>
        <Pressable
          onPress={() => setManualCalOpen((v) => !v)}
          style={({ pressed }) => [s.dateBtn, manualCalOpen && s.dateBtnOpen, pressed && { opacity: 0.85 }]}
        >
          <View style={s.dateIcon}>
            <Ionicons name="calendar" size={18} color={colors.forestDark} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.dateBtnLabel}>Selected day</Text>
            <Text style={s.dateBtnValue}>{prettyDate(manualDate)}</Text>
          </View>
          <Ionicons name={manualCalOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </Pressable>
        {manualCalOpen ? (
          <CalendarPicker
            value={manualDate}
            onChange={(v) => { setManualDate(v); setManualCalOpen(false); }}
          />
        ) : null}

        {!drafts ? (
          <>
            <Text style={[s.cap, { marginTop: 18 }]}>Book pages · {scanPages.length}</Text>
            <Text style={s.manualHint}>
              Take a clear photo of each page. The app reads the printed columns; check the results before saving.
            </Text>
            {scanPages.length === 0 ? (
              <Text style={s.manualHint}>
                Photograph every page of the day, in order. Keep the page flat, well lit, and fully inside the picture.
              </Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                {scanPages.map((p, i) => (
                  <Pressable key={i} onPress={() => setScanPages((list) => list.filter((_, j) => j !== i))} style={{ marginRight: 10 }}>
                    <Image source={{ uri: p.uri }} style={s.thumb} />
                    <Text style={[s.manualHint, { textAlign: 'center' }]}>Page {i + 1} · tap to remove</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
            <View style={[s.pdfActions, { marginBottom: 14 }]}>
              <Btn small variant="gold" icon="camera-outline" title="Take photo" style={{ flex: 1 }} onPress={() => addPages(true)} disabled={scanBusy} />
              <Btn small variant="soft" icon="images-outline" title="Gallery" style={{ flex: 1 }} onPress={() => addPages(false)} disabled={scanBusy} />
            </View>
            <Btn
              icon="scan"
              title={scanBusy ? 'Reading the book…' : `Read ${scanPages.length} page${scanPages.length === 1 ? '' : 's'}`}
              onPress={runScan}
              disabled={scanBusy || scanPages.length === 0}
            />
          </>
        ) : (
          <>
            <Text style={[s.cap, { marginTop: 18 }]}>
              {readyCount} ready · {checkCount} need checking
            </Text>
            <Text style={s.manualHint}>
              Customer codes are matched to your customer list. Products use catalog prices; adjust quantities with tally marks, confirm Paid or Not paid, and review every OCR match before saving.
            </Text>
            {drafts.length === 0 && <Text style={s.manualHint}>All sales have been handled.</Text>}
            {drafts.map((x) => (
              <Card key={x.key} style={{ marginBottom: 10, opacity: x.issues.length === 0 && !x.include ? 0.5 : 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={s.saleNo}>
                      {(() => {
                        const customer = manualCustomers.find((item) => item.id === x.customerId);
                        return customer
                          ? `${customer.name}${customer.code ? ` · ${customer.code}` : ''}`
                          : x.customerText || 'Cust';
                      })()}
                    </Text>
                    <Text style={s.saleSub}>Grid record {x.ref || '—'} · {fcfa(x.total)}</Text>
                  </View>
                  <Pill
                    label={x.issues.length ? 'Check' : !x.include ? 'Skipped' : x.paymentStatus === 'paid' ? 'Paid' : x.paymentStatus === 'partial' ? 'Part paid' : 'Not paid'}
                    tone={x.issues.length ? 'warn' : !x.include ? 'neutral' : x.paymentStatus === 'notPaid' ? 'warn' : 'ok'}
                  />
                </View>
                <View style={s.scanTableHeader}>
                  <Text style={[s.scanProduct, s.scanHead]}>Product</Text>
                  <Text style={[s.scanQty, s.scanHead]}>Qty</Text>
                  <Text style={[s.scanPrice, s.scanHead]}>Unit</Text>
                  <Text style={[s.scanAmount, s.scanHead]}>Total</Text>
                </View>
                {x.lines.map((l, i) => (
                  <View key={i} style={s.scanTableRow}>
                    <Field
                      accessibilityLabel="Product name"
                      value={l.text}
                      onChangeText={(text) => {
                        const product = matchProduct(text, manualProducts);
                        updateDraftLine(x.key, i, {
                          text,
                          productId: product?.id || null,
                          ...(product ? { unitPrice: Number(product.price) || 0 } : {}),
                        });
                      }}
                      style={s.scanProduct}
                      inputStyle={s.scanInput}
                    />
                    <TallyQuantity
                      value={l.qty}
                      onChange={(qty) => updateDraftLine(x.key, i, { qty })}
                    />
                    <Field
                      accessibilityLabel="Unit price"
                      keyboardType="number-pad"
                      value={String(l.unitPrice || '')}
                      onChangeText={(value) => updateDraftLine(x.key, i, { unitPrice: Number(value.replace(/[^\d]/g, '')) || 0 })}
                      style={s.scanPrice}
                      inputStyle={[s.scanInput, { textAlign: 'right' }]}
                    />
                    <Text style={[s.scanAmount, s.scanLineTotal]}>{fcfa(l.qty * l.unitPrice)}</Text>
                  </View>
                ))}
                <Btn
                  small
                  variant="soft"
                  icon="add-circle-outline"
                  title={addingProductTo === x.key ? 'Close product search' : 'Add product from catalog'}
                  style={{ alignSelf: 'flex-start', marginTop: 8 }}
                  onPress={() => {
                    setProductLookup('');
                    setAddingProductTo((current) => current === x.key ? null : x.key);
                  }}
                />
                {addingProductTo === x.key ? (
                  <View style={s.productSearchBox}>
                    <Field label="Find a product by name" value={productLookup} onChangeText={setProductLookup} />
                    <View style={s.productSuggestions}>
                      {manualProducts
                        .filter((product) => product.name.toLowerCase().includes(productLookup.trim().toLowerCase()))
                        .slice(0, 8)
                        .map((product) => (
                          <Chip
                            key={product.id}
                            label={`${product.name} · ${fcfa(product.price)}`}
                            onPress={() => addDraftProduct(x.key, product)}
                          />
                        ))}
                    </View>
                  </View>
                ) : null}
                <View style={s.scanSaleDetails}>
                  <Field
                    label="Customer code/name"
                    value={x.customerText || ''}
                    onChangeText={(customerText) => updateDraft(x.key, { customerText, customerId: findCustomer(customerText, manualCustomers)?.id || '' })}
                    placeholder="Code or Cust"
                    style={{ flex: 1 }}
                    inputStyle={s.scanInput}
                  />
                  <View style={s.statusChoices}>
                    <Text style={s.saleSub}>Payment status</Text>
                    <View style={{ flexDirection: 'row', gap: 5 }}>
                      <Chip label="Paid" active={x.paymentStatus === 'paid'} onPress={() => updateDraft(x.key, { paymentStatus: 'paid' })} />
                      <Chip label="Not paid" active={x.paymentStatus === 'notPaid'} onPress={() => updateDraft(x.key, { paymentStatus: 'notPaid' })} />
                    </View>
                  </View>
                </View>
                <View style={s.scanSaleDetails}>
                  <Field
                    label="Paid amount (FCFA)"
                    keyboardType="number-pad"
                    value={String(x.paid || '')}
                    onChangeText={(value) => updateDraft(x.key, { paid: Number(value.replace(/[^\d]/g, '')) || 0 })}
                    style={{ width: 160 }}
                    inputStyle={[s.scanInput, { textAlign: 'right' }]}
                  />
                  <Text style={[s.saleSub, { flex: 1, marginBottom: 14 }]}>
                    {x.paymentStatus === 'notPaid' ? `Credit · ${fcfa(Math.max(0, x.total - x.paid))}` : x.paymentStatus === 'paid' ? 'Settled' : `Balance · ${fcfa(Math.max(0, x.total - x.paid))}`}
                  </Text>
                </View>
                <Text style={s.saleSub}>Payment method</Text>
                <View style={s.scanMethods}>
                  {METHODS.map((method) => (
                    <Chip key={method} label={method} active={x.method === method} onPress={() => updateDraft(x.key, { method })} />
                  ))}
                </View>
                {x.issues.map((m, i) => (
                  <Text key={i} style={{ color: colors.danger, fontSize: 12, marginTop: 3 }}>• {m}</Text>
                ))}
                <Btn
                  small
                  variant={x.include ? 'dangerSoft' : 'soft'}
                  icon={x.include ? 'close' : 'add'}
                  title={x.include ? 'Skip this sale' : 'Include this sale'}
                  style={{ marginTop: 8 }}
                  onPress={() => toggleDraft(x.key)}
                />
              </Card>
            ))}
            <Card style={{ marginBottom: 10 }}>
              <Text style={s.cap}>Calculated totals</Text>
              <FlowRow label="Sales total" value={scanTotal} color={colors.ink} bold />
              <FlowRow label="Paid" value={scanPaid} color={colors.ok} />
              <FlowRow label="On credit" value={Math.max(0, scanTotal - scanPaid)} color={colors.warn} />
            </Card>
            <Card style={{ marginBottom: 10 }}>
              <Text style={s.cap}>Stock to reduce when saved</Text>
              {scanStock.length === 0 ? (
                <Text style={s.manualHint}>No tracked-stock products in the selected sales.</Text>
              ) : scanStock.map(({ product, qty }) => (
                <View key={product.id} style={s.stockPreviewRow}>
                  <Text style={s.stockPreviewName}>{product.name}</Text>
                  <Text style={[s.stockPreviewQty, Number(product.stock || 0) < qty && { color: colors.danger }]}>
                    {num(product.stock)} − {num(qty)} = {num(Number(product.stock || 0) - qty)}
                  </Text>
                </View>
              ))}
              {stockShortages.length > 0 && (
                <Text style={{ color: colors.danger, fontSize: 12, marginTop: 8 }}>
                  Stock is insufficient. Correct quantities or skip sales before saving.
                </Text>
              )}
            </Card>
            {checkCount > 0 && (
              <Text style={s.manualHint}>
                Correct the highlighted values above before saving. Only ready, included sales will be saved.
              </Text>
            )}
            <View style={s.pdfActions}>
              <Btn
                icon="checkmark-circle"
                title={scanSaving ? 'Saving…' : `Save ${readyCount} sale${readyCount === 1 ? '' : 's'}`}
                onPress={saveScanned}
                disabled={scanSaving || readyCount === 0 || stockShortages.length > 0}
                style={{ flex: 1 }}
              />
              <Btn variant="soft" title="Cancel" onPress={cancelScan} disabled={scanSaving} style={{ flex: 1 }} />
            </View>
            <Btn
              small
              variant="soft"
              icon="refresh"
              title="Scan again"
              style={{ marginTop: 8 }}
              onPress={() => { setDrafts(null); setScanPages([]); }}
              disabled={scanSaving}
            />
          </>
        )}
      </KeyboardSheet>

      <KeyboardSheet visible={manualOpen} title="Record sale manually" onClose={() => setManualOpen(false)} tall>
        <Text style={s.cap}>Sale date</Text>
        <View style={s.dateQuickRow}>
          <Chip
            label="Today"
            active={manualDate === todayInput}
            onPress={() => { setManualDate(todayInput); setManualCalOpen(false); }}
          />
          <Chip
            label="Yesterday"
            active={manualDate === yesterdayInput}
            onPress={() => { setManualDate(yesterdayInput); setManualCalOpen(false); }}
          />
        </View>
        <Pressable
          onPress={() => { Keyboard.dismiss(); setManualCalOpen((v) => !v); }}
          style={({ pressed }) => [s.dateBtn, manualCalOpen && s.dateBtnOpen, pressed && { opacity: 0.85 }]}
        >
          <View style={s.dateIcon}>
            <Ionicons name="calendar" size={18} color={colors.forestDark} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.dateBtnLabel}>Selected day</Text>
            <Text style={s.dateBtnValue}>{prettyDate(manualDate)}</Text>
          </View>
          <Ionicons name={manualCalOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </Pressable>
        {manualCalOpen ? (
          <CalendarPicker
            value={manualDate}
            onChange={(v) => { setManualDate(v); setManualCalOpen(false); }}
          />
        ) : null}

        <Btn
          small
          variant="soft"
          icon="scan-outline"
          title="Scan book pages instead"
          style={{ marginTop: 14 }}
          onPress={() => { setManualOpen(false); setScanPages([]); setDrafts(null); setScanOpen(true); }}
        />

        <Text style={[s.cap, { marginTop: 16 }]}>Customer</Text>
        <Chip label={manualCustomerId ? 'Clear customer' : 'Walk-in sale'} active={!manualCustomerId} onPress={() => setManualCustomerId('')} />
        {selectedManualCustomer ? <Text style={s.manualHint}>Selected: {selectedManualCustomer.name}</Text> : null}
        <Field
          label="Search customers"
          value={manualCustomerSearch}
          onChangeText={setManualCustomerSearch}
          placeholder="Name, phone or code"
        />
        <View style={s.manualCustomerList}>
          {shownManualCustomers.map((customer) => (
            <Chip
              key={customer.id}
              label={`${customer.name}${customer.balance > 0 ? ` · owes ${num(customer.balance)}` : ''}`}
              active={manualCustomerId === customer.id}
              onPress={() => setManualCustomerId(customer.id)}
            />
          ))}
          {shownManualCustomers.length === 0 && <Text style={s.manualHint}>No customers match your search.</Text>}
        </View>

        <Text style={[s.cap, { marginTop: 16 }]}>Products</Text>
        <Field label="Filter products" value={manualSearch} onChangeText={setManualSearch} placeholder="Search product name or barcode" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
          {['All', ...Array.from(new Set(manualProducts.map((product) => product.category)))].map((category) => (
            <Chip key={category} label={category} active={manualCategory === category} onPress={() => setManualCategory(category)} />
          ))}
        </ScrollView>
        {shownManualProducts.map((product) => (
          <View key={product.id} style={s.manualProduct}>
            <View style={{ flex: 1 }}>
              <Text style={s.manualProductName}>{product.name}</Text>
              <Text style={s.manualHint}>{product.category} · {fcfa(product.price)}</Text>
            </View>
            <Btn small variant="soft" icon="remove" title="" onPress={() => changeManualQty(product.id, -1)} disabled={!manualCart[product.id]} />
            <Text style={s.manualQty}>{manualCart[product.id] || 0}</Text>
            <Btn small variant="gold" icon="add" title="" onPress={() => changeManualQty(product.id, 1)} />
          </View>
        ))}
        {shownManualProducts.length === 0 && <Text style={s.manualHint}>No products match your filters.</Text>}

        <Text style={[s.cap, { marginTop: 16 }]}>Selected items · {fcfa(manualTotal)}</Text>
        {manualLines.map((item) => (
          <View key={item.id} style={s.manualSelectedLine}>
            <Text style={{ flex: 1, color: colors.ink, fontWeight: '700' }}>{item.qty} × {item.name}</Text>
            <Text style={{ color: colors.ink, fontWeight: '800' }}>{fcfa(item.qty * item.price)}</Text>
          </View>
        ))}
        <Field
          label="Amount paid (FCFA)"
          keyboardType="number-pad"
          value={manualPaid}
          onChangeText={setManualPaid}
          inputStyle={{ fontSize: 22, fontWeight: '800', minHeight: 58 }}
        />
        <Text style={s.manualHint}>Balance due: {fcfa(Math.max(0, manualTotal - parseAmount(manualPaid)))}</Text>
        <Text style={[s.cap, { marginTop: 14 }]}>Payment method</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, marginBottom: 14 }}>
          {METHODS.map((method) => (
            <Chip key={method} icon={METHOD_ICONS[method]} label={method} active={manualMethod === method} onPress={() => setManualMethod(method)} />
          ))}
        </View>
        <Btn
          icon="checkmark-circle"
          title={manualSaving ? 'Recording…' : `Record sale · ${fcfa(manualTotal)}`}
          onPress={() => saveManualSale(false)}
          disabled={manualSaving || manualLines.length === 0 || parseAmount(manualPaid) > manualTotal}
        />
      </KeyboardSheet>

      <KeyboardSheet visible={!!editingSaleDate} title="Edit sale date" onClose={() => { setEditingSaleDate(null); setSaleCalOpen(false); }}>
        <Card style={{ marginBottom: 16 }}>
          <Text style={{ color: colors.muted, fontWeight: '600' }}>{editingSaleDate?.receipt_no}</Text>
          <Text style={{ color: colors.ink, fontWeight: '700', marginTop: 4 }}>{editingSaleDate?.customer_name || 'Walk-in'}</Text>
        </Card>
        <Text style={s.cap}>Sale date</Text>
        <Pressable
          onPress={() => { Keyboard.dismiss(); setSaleCalOpen((value) => !value); }}
          style={({ pressed }) => [s.dateBtn, saleCalOpen && s.dateBtnOpen, pressed && { opacity: 0.85 }]}
        >
          <View style={s.dateIcon}><Ionicons name="calendar" size={18} color={colors.forestDark} /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.dateBtnLabel}>Selected day</Text>
            <Text style={s.dateBtnValue}>{prettyDate(saleDate)}</Text>
          </View>
          <Ionicons name={saleCalOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </Pressable>
        {saleCalOpen ? (
          <CalendarPicker value={saleDate} onChange={(value) => { setSaleDate(value); setSaleCalOpen(false); }} />
        ) : null}
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 10, marginBottom: 14 }}>
          The sale, its recorded payments, customer ledger entry, and stock movement dates will be updated together.
        </Text>
        <Btn icon="checkmark-circle" title={busy ? 'Saving…' : 'Save sale date'} onPress={saveSaleDate} disabled={busy} />
      </KeyboardSheet>

      <KeyboardSheet visible={!!editingSale} title="Edit amount paid" onClose={() => setEditingSale(null)}>
        <Card style={{ marginBottom: 16 }}>
          <Text style={{ color: colors.muted, fontWeight: '600' }}>{editingSale?.receipt_no}</Text>
          <Money value={editingSale?.total} size={26} />
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>Sale total</Text>
        </Card>
        <Field label="Amount paid (FCFA)" keyboardType="number-pad" value={paidInput} onChangeText={setPaidInput} inputStyle={{ fontSize: 22, fontWeight: '800', minHeight: 58 }} />
        {parseAmount(paidInput) < (editingSale?.total || 0) && (
          <Text style={{ color: colors.warn, fontWeight: '700', marginBottom: 14 }}>
            Remaining credit: {fcfa((editingSale?.total || 0) - parseAmount(paidInput))}
          </Text>
        )}
        <Text style={s.cap}>Payment method for the corrected amount</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, marginBottom: 14 }}>
          {METHODS.map((m) => <Chip key={m} icon={METHOD_ICONS[m]} label={m} active={paymentMethod === m} onPress={() => setPaymentMethod(m)} />)}
        </View>
        <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 14 }}>
          The previous payment entries are kept and marked reversed, then the corrected amount is recorded. The change is written to the audit log.
        </Text>
        <Btn icon="checkmark-circle" title={busy ? 'Saving…' : 'Save payment adjustment'} onPress={saveSalePayment} disabled={busy || parseAmount(paidInput) > (editingSale?.total || 0)} />
      </KeyboardSheet>

      <KeyboardSheet visible={expOpen} title={editingExpense ? 'Edit expense' : 'New expense'} onClose={closeExpenseEditor}>
        <Text style={s.cap}>Expense date</Text>
        <Pressable
          onPress={() => { Keyboard.dismiss(); setExpCalOpen((value) => !value); }}
          style={({ pressed }) => [s.dateBtn, expCalOpen && s.dateBtnOpen, pressed && { opacity: 0.85 }]}
        >
          <View style={s.dateIcon}><Ionicons name="calendar" size={18} color={colors.forestDark} /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.dateBtnLabel}>Selected day</Text>
            <Text style={s.dateBtnValue}>{prettyDate(expDate)}</Text>
          </View>
          <Ionicons name={expCalOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </Pressable>
        {expCalOpen ? (
          <CalendarPicker value={expDate} onChange={(value) => { setExpDate(value); setExpCalOpen(false); }} />
        ) : null}
        <Text style={s.cap}>Category</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, marginBottom: 14 }}>
          {EXPENSE_CATEGORIES.map((c) => <Chip key={c} label={c} active={expCat === c} onPress={() => setExpCat(c)} />)}
        </View>
        <Field label="Amount (FCFA)" keyboardType="number-pad" value={expAmt} onChangeText={setExpAmt} inputStyle={{ fontSize: 22, fontWeight: '800', minHeight: 58 }} />
        <Text style={s.cap}>Paid with</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, marginBottom: 14 }}>
          {METHODS.map((m) => <Chip key={m} icon={METHOD_ICONS[m]} label={m} active={expMethod === m} onPress={() => setExpMethod(m)} />)}
        </View>
        <Field label="Note" value={expNote} onChangeText={setExpNote} />
        <Btn icon="checkmark" title={busy ? 'Saving…' : editingExpense ? 'Save changes' : 'Save expense'} onPress={saveExpense} disabled={busy || parseAmount(expAmt) <= 0} />
      </KeyboardSheet>

      <KeyboardSheet visible={!!cancelId} title="Cancel sale" onClose={() => setCancelId(null)}>
        <Text style={{ color: colors.muted, marginBottom: 14, lineHeight: 20 }}>
          The sale stays on record as cancelled. Stock is restored and any credit is reversed. A reason is required.
        </Text>
        <Field label="Reason" value={reason} onChangeText={setReason} />
        <Btn variant="danger" icon="close-circle" title={busy ? 'Cancelling…' : 'Confirm cancellation'} onPress={doCancel} disabled={busy || !reason.trim()} />
      </KeyboardSheet>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  rangeBtn: {
    flexDirection: 'row', alignItems: 'center', marginTop: 16, backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 16, paddingHorizontal: 14, paddingVertical: 13, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
  },
  rangeText: { flex: 1, color: '#fff', fontWeight: '800', fontSize: 16, marginLeft: 10 },
  rangeChange: { color: colors.gold, fontWeight: '700', fontSize: 13, marginRight: 6 },
  qChip: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.12)', marginRight: 8,
  },
  qChipActive: { backgroundColor: colors.gold },
  qText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  heroLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: '600', marginTop: 22 },
  miniRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  mini: { flex: 1, backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: radius.md, padding: 10 },
  miniLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 11, fontWeight: '600', marginBottom: 4 },

  pdfTitle: { fontSize: 15, fontWeight: '800', color: colors.ink },
  pdfSub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  pdfActions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  receiptActions: { flexDirection: 'row', gap: 6, marginTop: 8 },
  manualCustomerList: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, marginBottom: 8 },
  manualProduct: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingVertical: 8, gap: 7 },
  manualProductName: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  manualHint: { color: colors.muted, fontSize: 12, marginTop: 3 },
  manualQty: { minWidth: 22, textAlign: 'center', color: colors.ink, fontWeight: '800' },
  manualSelectedLine: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: 8 },
  thumb: { width: 96, height: 128, borderRadius: 10, backgroundColor: '#EFEBE0' },
  scanTableHeader: { flexDirection: 'row', alignItems: 'center', marginTop: 14, paddingBottom: 5, borderBottomWidth: 1, borderBottomColor: colors.line },
  scanTableRow: { flexDirection: 'row', alignItems: 'center', gap: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  scanProduct: { flex: 1, minWidth: 0 },
  scanQty: { width: 88 },
  scanPrice: { width: 76 },
  scanAmount: { width: 82, textAlign: 'right' },
  tallyControl: { width: 88, alignItems: 'center', marginBottom: 12 },
  tallyButtons: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' },
  tallyButton: { width: 27, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.forestTint },
  tallyValue: { minWidth: 20, color: colors.ink, fontSize: 14, fontWeight: '800', textAlign: 'center' },
  tallyMarks: { maxWidth: '100%', color: colors.forest, fontSize: 12, fontWeight: '800', marginTop: 1 },
  productSearchBox: { backgroundColor: colors.forestTint, padding: 10, borderRadius: 12, marginTop: 8, marginBottom: 8 },
  productSuggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  statusChoices: { flex: 1 },
  scanHead: { color: colors.muted, fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  scanInput: { minHeight: 38, fontSize: 12, paddingHorizontal: 6, paddingVertical: 4 },
  scanLineTotal: { color: colors.ink, fontSize: 11, fontWeight: '700' },
  scanSaleDetails: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 10 },
  scanMethods: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, marginTop: 4 },
  stockPreviewRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  stockPreviewName: { flex: 1, color: colors.ink, fontSize: 13, fontWeight: '700' },
  stockPreviewQty: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  stockIntakeGroup: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  stockIntakeHeading: { flexDirection: 'row', alignItems: 'center' },
  stockIntakeName: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  stockIntakeSub: { color: colors.muted, fontSize: 11, marginTop: 3 },
  stockIntakeTotal: { color: colors.forest, fontSize: 13, fontWeight: '900' },
  stockIntakeEntry: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', paddingLeft: 44, paddingTop: 8, columnGap: 8 },
  stockIntakeEntryDate: { color: colors.muted, fontSize: 10 },
  stockIntakeEntryQty: { color: colors.forest, fontSize: 10, fontWeight: '800' },
  stockIntakeEntrySource: { flexBasis: '100%', color: colors.faint, fontSize: 10, marginTop: 3 },
  expenseRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  expenseDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  expenseName: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  expenseSub: { color: colors.muted, fontSize: 11, marginTop: 3 },
  expenseActions: { alignItems: 'flex-end', marginLeft: 8 },
  expenseAmount: { color: colors.danger, fontSize: 13, fontWeight: '800' },
  expenseEdit: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 8, height: 30, marginTop: 3, borderRadius: 8, backgroundColor: colors.forestTint },
  expenseEditText: { color: colors.forest, fontSize: 11, fontWeight: '700' },

  // Date picker (manual sale / scan)
  dateQuickRow: { flexDirection: 'row', marginBottom: 10 },
  dateBtn: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 14,
    borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 11,
  },
  dateBtnOpen: { borderColor: colors.gold },
  dateIcon: {
    width: 36, height: 36, borderRadius: 18, backgroundColor: colors.goldTint,
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  dateBtnLabel: { fontSize: 11, color: colors.muted, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  dateBtnValue: { fontSize: 16, color: colors.ink, fontWeight: '800', marginTop: 2 },

  cap: { fontSize: 12, fontWeight: '800', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 12 },
  split: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden', backgroundColor: '#EFEBE0' },
  splitPaid: { backgroundColor: colors.ok },
  splitCredit: { backgroundColor: colors.warn },
  legend: { flexDirection: 'row', gap: 18, marginTop: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center' },
  legendDot: { width: 10, height: 10, borderRadius: 5, marginRight: 6 },
  legendText: { fontSize: 13, fontWeight: '600', color: colors.ink },

  flow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7 },
  flowLabel: { flex: 1, marginLeft: 10, color: colors.muted, fontWeight: '600', fontSize: 14 },
  flowVal: { fontWeight: '800', fontSize: 15 },
  flowDivider: { height: 1, backgroundColor: colors.line, marginVertical: 8 },
  netRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  netLabel: { fontSize: 15, fontWeight: '800', color: colors.ink },
  netVal: { fontSize: 24, fontWeight: '900', letterSpacing: -0.5 },
  fine: { fontSize: 11, color: colors.muted, marginTop: 8 },
  grid: { flexDirection: 'row', gap: 10, marginTop: 14 },

  methodHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  methodName: { flex: 1, marginLeft: 10, fontWeight: '700', color: colors.ink, fontSize: 14 },
  methodTotal: { fontWeight: '800', color: colors.ink, fontSize: 14 },
  methodSub: { fontSize: 12, color: colors.muted, marginTop: 6 },
  track: { height: 8, borderRadius: 4, backgroundColor: '#EFEBE0', overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  note: { flexDirection: 'row', backgroundColor: colors.forestTint, borderRadius: 12, padding: 12, marginTop: 4 },
  noteText: { flex: 1, marginLeft: 8, color: colors.muted, fontSize: 12, lineHeight: 18 },
  rank: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.goldTint, alignItems: 'center', justifyContent: 'center' },
  rankText: { fontWeight: '900', color: '#8A6A1E', fontSize: 13 },
  saleNo: { fontSize: 15, fontWeight: '800', color: colors.ink },
  saleSub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  saleTotal: { fontSize: 16, fontWeight: '800', color: colors.ink },
  saleActions: { flexDirection: 'row', gap: 8, marginTop: 12 },
});