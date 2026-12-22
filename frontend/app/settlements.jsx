import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Hero, Btn, Field, SearchBox, Row, Avatar, Empty, useLoad, ScreenShimmer, screenStyle, body } from '../src/components/ui';
import KeyboardSheet from '../src/components/KeyboardSheet';
import { createStockExchange, deleteStockExchange, getCustomers, getProducts, getSettlementActivities, recordGoodsSettlement, updateStockExchange } from '../src/api/repo';
import { fcfa, fmtDateTime, parseAmount, uid } from '../src/utils';
import { colors } from '../src/theme';

/* ---------- Small building blocks ---------- */

function Section({ number, title, hint, children }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <View style={styles.stepNumber}><Text style={styles.stepNumberText}>{number}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.stepTitle}>{title}</Text>
          {hint ? <Text style={styles.stepHint}>{hint}</Text> : null}
        </View>
      </View>
      <View style={{ marginTop: 12 }}>{children}</View>
    </View>
  );
}

function Initial({ name, big }) {
  return (
    <View style={[styles.initial, big && styles.initialBig]}>
      <Text style={[styles.initialText, big && { fontSize: 17 }]}>{name.slice(0, 1).toUpperCase()}</Text>
    </View>
  );
}

// Tap-based quantity control: no keyboard needed.
function QtyStepper({ label, sub, value, onChange, max }) {
  const n = parseAmount(value) || 0;
  const dec = () => onChange(String(Math.max(1, n - 1)));
  const inc = () => onChange(String(max ? Math.min(max, n + 1) : n + 1));
  return (
    <View style={styles.stepperRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.stepperLabel} numberOfLines={1}>{label}</Text>
        {sub ? <Text style={styles.stepperSub}>{sub}</Text> : null}
      </View>
      <View style={styles.stepper}>
        <Pressable onPress={dec} disabled={n <= 1} hitSlop={6} style={[styles.stepperBtn, n <= 1 && { opacity: 0.35 }]} accessibilityLabel="Decrease quantity">
          <Ionicons name="remove" size={20} color={colors.forest} />
        </Pressable>
        <Text style={styles.stepperValue}>{n}</Text>
        <Pressable onPress={inc} disabled={!!max && n >= max} hitSlop={6} style={[styles.stepperBtn, !!max && n >= max && { opacity: 0.35 }]} accessibilityLabel="Increase quantity">
          <Ionicons name="add" size={20} color={colors.forest} />
        </Pressable>
      </View>
    </View>
  );
}

function SummaryLine({ label, value, color, bold }) {
  return (
    <View style={styles.summaryLine}>
      <Text style={[styles.summaryLabel, bold && { color: colors.ink, fontWeight: '800' }]}>{label}</Text>
      <Text style={[styles.summaryValue, color && { color }, bold && { fontWeight: '900' }]}>{value}</Text>
    </View>
  );
}

function activityValue(activity) {
  if (activity.type === 'stock_exchange') {
    return [...(activity.outgoingItems || []), ...(activity.incomingItems || [])]
      .reduce((total, item) => {
        const value = Number(item.line_total ?? (Number(item.unit_price || 0) * Number(item.qty || 0)));
        return total + (Number.isFinite(value) ? value : 0);
      }, 0);
  }
  return Number(activity.amountApplied ?? activity.cashAmount ?? 0);
}

function ProductPicker({ title, products, selected, onSelect, excludeId }) {
  const [query, setQuery] = useState('');
  const matches = products.filter((product) =>
    product.id !== excludeId && product.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const chosen = products.find((product) => product.id === selected);
  return (
    <View>
      <Text style={styles.fieldHeading}>{title}</Text>
      {chosen ? (
        <View style={styles.selectedProduct}>
          <Initial name={chosen.name} big />
          <View style={{ flex: 1 }}>
            <Text style={styles.selectedProductName} numberOfLines={1}>{chosen.name}</Text>
            <Text style={styles.selectedProductMeta}>{fcfa(chosen.price)} each · {chosen.stock} in stock</Text>
          </View>
          <Btn small variant="soft" title="Change" onPress={() => { onSelect(''); setQuery(''); }} />
        </View>
      ) : (
        <>
          <SearchBox value={query} onChangeText={setQuery} placeholder="Search tracked products" />
          <View style={styles.listBox}>
            {matches.slice(0, 6).map((product, index, list) => (
              <Row
                key={product.id}
                last={index === list.length - 1}
                leading={<Initial name={product.name} />}
                left={product.name}
                sub={`${product.stock} in stock`}
                right={fcfa(product.price)}
                onPress={() => { onSelect(product.id); setQuery(''); }}
              />
            ))}
            {matches.length === 0 ? <Empty icon="search-outline" title="No product found" hint="Try another product name." /> : null}
          </View>
          {matches.length > 6 ? <Text style={styles.resultHint}>Showing 6 of {matches.length} matches. Refine your search to see another.</Text> : null}
        </>
      )}
    </View>
  );
}

/* ---------- Screen ---------- */

export default function Settlements() {
  const [data, reload, loading] = useLoad(async () => {
    const [products, customers, activities] = await Promise.all([getProducts(), getCustomers(), getSettlementActivities()]);
    return { products: products.filter((product) => product.tracked), customers, activities };
  });
  const [mode, setMode] = useState('debt');
  const [customerId, setCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [cash, setCash] = useState('');
  const [goodsProductId, setGoodsProductId] = useState('');
  const [goodsQty, setGoodsQty] = useState('1');
  const [outProductId, setOutProductId] = useState('');
  const [outQty, setOutQty] = useState('1');
  const [inProductId, setInProductId] = useState('');
  const [inQty, setInQty] = useState('1');
  const [exchangeCustomer, setExchangeCustomer] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingActivity, setEditingActivity] = useState(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historySort, setHistorySort] = useState('latest');
  const [editOutProductId, setEditOutProductId] = useState('');
  const [editOutQty, setEditOutQty] = useState('1');
  const [editInProductId, setEditInProductId] = useState('');
  const [editInQty, setEditInQty] = useState('1');
  const [editCustomer, setEditCustomer] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingActivityId, setDeletingActivityId] = useState('');
  const [kbHeight, setKbHeight] = useState(0);
  const keyRef = useRef(uid());

  // Extra scroll room while the keyboard is open, so the focused field can always be scrolled above it.
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvt, (e) => setKbHeight(e.endCoordinates?.height || 0));
    const hide = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const products = data?.products || [];
  const customers = data?.customers || [];
  const customer = customers.find((item) => item.id === customerId);
  const goodsProduct = products.find((product) => product.id === goodsProductId);
  const goodsCount = parseAmount(goodsQty);
  const goodsValue = goodsProduct && goodsCount > 0 ? goodsProduct.price * goodsCount : 0;
  const cashAmount = parseAmount(cash);
  const amountApplied = cashAmount + goodsValue;
  const exchangeOut = products.find((product) => product.id === outProductId);
  const exchangeIn = products.find((product) => product.id === inProductId);
  const exchangeOutCount = parseAmount(outQty);
  const exchangeInCount = parseAmount(inQty);
  const editExchangeOut = products.find((product) => product.id === editOutProductId);
  const editExchangeIn = products.find((product) => product.id === editInProductId);
  const editExchangeOutCount = parseAmount(editOutQty);
  const editExchangeInCount = parseAmount(editInQty);
  const matchingCustomers = useMemo(() => customers.filter((item) =>
    (item.name + ' ' + (item.phone || '') + ' ' + (item.code || '')).toLowerCase().includes(customerSearch.trim().toLowerCase())
  ), [customers, customerSearch]);
  const owingCustomers = matchingCustomers.filter((item) => item.balance > 0);
  const overpaid = !!customer && amountApplied > customer.balance;
  const clearedPct = customer && customer.balance > 0 ? Math.min(1, amountApplied / customer.balance) : 0;
  const historyQuery = historySearch.trim().toLowerCase();
  const historyActivities = (data?.activities || []).filter((activity) => {
    if (!historyQuery) return true;
    const searchable = [
      activity.type === 'stock_exchange' ? 'drink exchange stock exchange' : 'debt settlement payment',
      activity.customer_name,
      fmtDateTime(activity.created_at),
      activity.cashAmount,
      activity.goodsValue,
      activityValue(activity),
      ...(activity.outgoingItems || []).map((item) => item.product_name),
      ...(activity.incomingItems || []).map((item) => item.product_name),
    ].filter(Boolean).join(' ').toLowerCase();
    return searchable.includes(historyQuery);
  }).sort((left, right) => {
    if (historySort === 'price-desc') return activityValue(right) - activityValue(left) || Number(right.created_at || 0) - Number(left.created_at || 0);
    if (historySort === 'price-asc') return activityValue(left) - activityValue(right) || Number(right.created_at || 0) - Number(left.created_at || 0);
    return Number(right.created_at || 0) - Number(left.created_at || 0);
  });

  async function submitDebtSettlement() {
    if (busy) return;
    Keyboard.dismiss();
    setBusy(true);
    try {
      const goodsItems = goodsProductId && goodsCount > 0 ? [{ productId: goodsProductId, qty: goodsCount }] : [];
      const result = await recordGoodsSettlement({
        idempotencyKey: keyRef.current,
        customerId,
        cashAmount,
        goodsItems,
      });
      keyRef.current = uid();
      const remaining = Math.max(0, Number(customer.balance) - amountApplied);
      setCash('');
      setGoodsProductId('');
      setGoodsQty('1');
      setCustomerId('');
      await reload();
      Alert.alert('Payment recorded', `${fcfa(amountApplied)} applied to ${customer.name}'s bill. Remaining balance: ${fcfa(remaining)}. Goods were added to stock; only cash is counted as cash.`);
      return result;
    } catch (error) {
      Alert.alert('Cannot record payment', error.message || String(error));
    } finally {
      setBusy(false);
    }
  }

  async function submitExchange() {
    if (busy) return;
    Keyboard.dismiss();
    setBusy(true);
    try {
      await createStockExchange({
        idempotencyKey: keyRef.current,
        outgoingProductId: outProductId,
        outgoingQty: exchangeOutCount,
        incomingProductId: inProductId,
        incomingQty: exchangeInCount,
        customerName: exchangeCustomer,
      });
      keyRef.current = uid();
      setOutProductId('');
      setInProductId('');
      setOutQty('1');
      setInQty('1');
      setExchangeCustomer('');
      await reload();
      Alert.alert('Exchange recorded', `${exchangeOutCount} ${exchangeOut.name} out; ${exchangeInCount} ${exchangeIn.name} returned to stock.`);
    } catch (error) {
      Alert.alert('Cannot record exchange', error.message || String(error));
    } finally {
      setBusy(false);
    }
  }

  function startEditExchange(activity) {
    const outgoing = activity.outgoingItems?.[0];
    const incoming = activity.incomingItems?.[0];
    setEditingActivity(activity);
    setEditOutProductId(String(outgoing?.productId || ''));
    setEditOutQty(String(outgoing?.qty || 1));
    setEditInProductId(String(incoming?.productId || ''));
    setEditInQty(String(incoming?.qty || 1));
    setEditCustomer(activity.customer_name || '');
  }

  async function saveExchangeEdit() {
    if (savingEdit || !editingActivity) return;
    if (!editExchangeOut || !editExchangeIn || editExchangeOut.id === editExchangeIn.id ||
      editExchangeOutCount <= 0 || editExchangeInCount <= 0 ||
      !Number.isSafeInteger(editExchangeOutCount) || !Number.isSafeInteger(editExchangeInCount)) {
      Alert.alert('Invalid exchange', 'Choose two different products and enter positive whole-number quantities.');
      return;
    }
    Keyboard.dismiss();
    setSavingEdit(true);
    try {
      await updateStockExchange(editingActivity.id || String(editingActivity._id), {
        outgoingProductId: editOutProductId,
        outgoingQty: editExchangeOutCount,
        incomingProductId: editInProductId,
        incomingQty: editExchangeInCount,
        customerName: editCustomer,
      });
      setEditingActivity(null);
      await reload();
      Alert.alert('Exchange updated', 'The exchange details and stock have been updated.');
    } catch (error) {
      Alert.alert('Cannot update exchange', error.message || String(error));
    } finally {
      setSavingEdit(false);
    }
  }

  function confirmDeleteExchange(activity) {
    if (deletingActivityId) return;
    Alert.alert(
      'Delete exchange?',
      'This exchange will be removed and its stock changes reversed. Deletion may be blocked if the returned stock has since been used.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete exchange',
          style: 'destructive',
          onPress: async () => {
            const activityId = activity.id || String(activity._id);
            setDeletingActivityId(activityId);
            try {
              await deleteStockExchange(activityId);
              await reload();
              Alert.alert('Exchange deleted', 'The exchange was removed and stock was adjusted.');
            } catch (error) {
              Alert.alert('Cannot delete exchange', error.message || String(error));
            } finally {
              setDeletingActivityId('');
            }
          },
        },
      ],
    );
  }

  if (loading && !data) return <ScreenShimmer variant="detail" />;

  return (
    <ScrollView
      style={screenStyle}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      automaticallyAdjustKeyboardInsets
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: 40 + kbHeight }}
    >
      <Hero eyebrow="Cash, customer debt & inventory" title="Settlements & exchanges">
        <Text style={styles.heroText}>
          Record money and goods separately, or track one drink exchanged for another.
        </Text>
      </Hero>

      <View style={body}>
        {/* Segmented control */}
        <View style={styles.modeSwitch}>
          {[
            { key: 'debt', icon: 'wallet-outline', title: 'Debt payment', sub: 'Cash + returned goods' },
            { key: 'exchange', icon: 'swap-horizontal-outline', title: 'Drink exchange', sub: 'Swap one stock item' },
          ].map((item) => {
            const active = mode === item.key;
            return (
              <Pressable key={item.key} onPress={() => { Keyboard.dismiss(); setMode(item.key); }} style={[styles.modeButton, active && styles.modeButtonActive]}>
                <Ionicons name={item.icon} size={20} color={active ? '#fff' : colors.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modeTitle, active && { color: '#fff' }]}>{item.title}</Text>
                  <Text style={[styles.modeSubtitle, active && { color: 'rgba(255,255,255,0.75)' }]}>{item.sub}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {mode === 'debt' ? (
          <>
            <View style={styles.infoBanner}>
              <Ionicons name="information-circle" size={19} color={colors.forest} />
              <Text style={styles.infoText}>
                Goods received reduce the customer's debt but never increase the cash total.
              </Text>
            </View>

            <Section number="1" title="Choose the customer" hint="Only customers with an outstanding balance are listed.">
              {customer ? (
                <View style={styles.selectedProduct}>
                  <Avatar name={customer.name} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.selectedProductName} numberOfLines={1}>{customer.name}</Text>
                    <Text style={[styles.selectedProductMeta, { color: colors.danger, fontWeight: '700' }]}>Owes {fcfa(customer.balance)}</Text>
                  </View>
                  <Btn small variant="soft" title="Change" onPress={() => setCustomerId('')} />
                </View>
              ) : (
                <>
                  <SearchBox value={customerSearch} onChangeText={setCustomerSearch} placeholder="Find customer by name, phone or code" />
                  <View style={styles.listBox}>
                    {owingCustomers.slice(0, 12).map((item, index, list) => (
                      <Row
                        key={item.id}
                        last={index === list.length - 1}
                        leading={<Avatar name={item.name} />}
                        left={item.name}
                        sub={item.phone || item.code || undefined}
                        right={fcfa(item.balance)}
                        rightColor={colors.danger}
                        onPress={() => { setCustomerId(item.id); setCustomerSearch(''); }}
                      />
                    ))}
                    {customers.filter((item) => item.balance > 0).length === 0 ? <Empty icon="people-outline" title="No open customer debts" /> : null}
                    {customers.some((item) => item.balance > 0) && owingCustomers.length === 0 ? <Empty icon="search-outline" title="No customer found" hint="Try another name, phone or code." /> : null}
                  </View>
                </>
              )}
            </Section>

            <Section number="2" title="Enter what was received" hint="Cash and returned products are recorded separately.">
              <Field label="Cash received (FCFA)" keyboardType="number-pad" value={cash} onChangeText={(value) => setCash(value.replace(/[^0-9]/g, ''))} placeholder="0" />
              {customer && customer.balance > 0 ? (
                <View style={styles.chipRow}>
                  <Pressable onPress={() => setCash(String(Math.max(0, Math.round(customer.balance - goodsValue))))} style={styles.chip}>
                    <Ionicons name="flash-outline" size={14} color={colors.forest} />
                    <Text style={styles.chipText}>Full balance</Text>
                  </Pressable>
                  {cash ? (
                    <Pressable onPress={() => setCash('')} style={[styles.chip, { backgroundColor: '#fff' }]}>
                      <Ionicons name="close" size={14} color={colors.muted} />
                      <Text style={[styles.chipText, { color: colors.muted }]}>Clear</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.divider} />

              <ProductPicker title="Drink received as payment (optional)" products={products} selected={goodsProductId} onSelect={setGoodsProductId} />
              {goodsProduct ? (
                <QtyStepper
                  label={`Quantity · ${goodsProduct.name}`}
                  sub={`Worth ${fcfa(goodsValue)}`}
                  value={goodsQty}
                  onChange={setGoodsQty}
                />
              ) : null}
            </Section>

            <Section number="3" title="Review before saving" hint="Confirm the debt applied and cash actually received.">
              <View style={styles.receipt}>
                <Text style={styles.receiptEyebrow}>APPLIED TO DEBT</Text>
                <Text style={[styles.receiptTotal, overpaid && { color: colors.danger }]}>{fcfa(amountApplied)}</Text>

                {customer ? (
                  <View style={{ marginTop: 12 }}>
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${Math.round(clearedPct * 100)}%` }, overpaid && { backgroundColor: colors.danger }]} />
                    </View>
                    <Text style={styles.progressText}>{Math.round(clearedPct * 100)}% of {fcfa(customer.balance)} cleared</Text>
                  </View>
                ) : null}

                <View style={styles.dashed} />
                <SummaryLine label="Cash collected" value={fcfa(cashAmount)} />
                <SummaryLine label="Goods received (not cash)" value={fcfa(goodsValue)} />
                {customer ? (
                  <SummaryLine label="Balance after payment" value={fcfa(Math.max(0, customer.balance - amountApplied))} color={overpaid ? colors.danger : colors.forest} bold />
                ) : null}
                {overpaid ? (
                  <View style={styles.warn}>
                    <Ionicons name="alert-circle" size={16} color={colors.danger} />
                    <Text style={styles.warnText}>Cash plus goods cannot exceed the outstanding balance.</Text>
                  </View>
                ) : null}
              </View>
            </Section>

            <Btn
              variant="gold"
              icon="checkmark-circle"
              title={busy ? 'Recording…' : 'Record payment'}
              onPress={submitDebtSettlement}
              disabled={busy || !customer || amountApplied <= 0 || amountApplied > (customer?.balance || 0) || (goodsProduct && goodsCount <= 0)}
              style={{ marginTop: 16 }}
            />
          </>
        ) : (
          <>
            <View style={styles.infoBanner}>
              <Ionicons name="information-circle" size={19} color={colors.forest} />
              <Text style={styles.infoText}>
                The returned drink is added to stock and the drink handed out is deducted.
              </Text>
            </View>

            <Section number="1" title="Exchange details" hint="Customer name is optional and appears in stock history.">
              <Field label="Customer name (optional)" value={exchangeCustomer} onChangeText={setExchangeCustomer} placeholder="Name for the exchange record" />
            </Section>

            <Section number="2" title="What leaves stock">
              <ProductPicker title="Drink given to customer" products={products} selected={outProductId} onSelect={setOutProductId} excludeId={inProductId} />
              {exchangeOut ? (
                <QtyStepper
                  label={`Quantity given · ${exchangeOut.name}`}
                  sub={`${exchangeOut.stock} available`}
                  value={outQty}
                  onChange={setOutQty}
                  max={exchangeOut.stock}
                />
              ) : null}
            </Section>

            <Section number="3" title="What comes back">
              <ProductPicker title="Drink received back into stock" products={products} selected={inProductId} onSelect={setInProductId} excludeId={outProductId} />
              {exchangeIn ? (
                <QtyStepper label={`Quantity received · ${exchangeIn.name}`} value={inQty} onChange={setInQty} />
              ) : null}
            </Section>

            {exchangeOut && exchangeIn ? (
              <View style={styles.receipt}>
                <Text style={styles.receiptEyebrow}>STOCK MOVEMENT</Text>
                <View style={styles.moveRow}>
                  <View style={[styles.moveBadge, { backgroundColor: colors.dangerTint }]}><Ionicons name="arrow-down" size={14} color={colors.danger} /></View>
                  <Text style={[styles.moveText, { color: colors.danger }]}>−{exchangeOutCount} {exchangeOut.name}</Text>
                </View>
                <View style={styles.moveRow}>
                  <View style={[styles.moveBadge, { backgroundColor: colors.forestTint }]}><Ionicons name="arrow-up" size={14} color={colors.ok || colors.forest} /></View>
                  <Text style={[styles.moveText, { color: colors.ok || colors.forest }]}>+{exchangeInCount} {exchangeIn.name}</Text>
                </View>
              </View>
            ) : null}

            <Btn
              variant="gold"
              icon="swap-horizontal"
              title={busy ? 'Recording…' : 'Record exchange'}
              onPress={submitExchange}
              disabled={busy || !exchangeOut || !exchangeIn || exchangeOut.id === exchangeIn.id || exchangeOutCount <= 0 || exchangeInCount <= 0 || exchangeOutCount > (exchangeOut?.stock || 0)}
              style={{ marginTop: 16 }}
            />
          </>
        )}

        <Section number="4" title="Transaction history" hint="All debt settlements and exchanges, newest first.">
          <SearchBox
            value={historySearch}
            onChangeText={setHistorySearch}
            placeholder="Search customer, product, date or amount"
          />
          <View style={styles.historySort}>
            {[
              { key: 'latest', label: 'Latest', icon: 'time-outline' },
              { key: 'price-asc', label: 'Price low to high', icon: 'trending-up' },
              { key: 'price-desc', label: 'Price high to low', icon: 'trending-down' },
            ].map((option) => (
              <Pressable
                key={option.key}
                onPress={() => setHistorySort(option.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: historySort === option.key }}
                style={[styles.historySortButton, historySort === option.key && styles.historySortButtonActive]}
              >
                <Ionicons name={option.icon} size={14} color={historySort === option.key ? '#fff' : colors.muted} />
                <Text style={[styles.historySortLabel, historySort === option.key && styles.historySortLabelActive]}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
          {historyActivities.length === 0 ? (
            <Empty
              icon={historyQuery ? 'search-outline' : 'receipt-outline'}
              title={historyQuery ? 'No matching transactions' : 'No transactions yet'}
              hint={historyQuery ? 'Try another customer, product, date or amount.' : 'Recorded settlements and exchanges will appear here.'}
            />
          ) : (
            <View style={styles.activityList}>
              {historyActivities.map((activity, index, list) => {
                const isExchange = activity.type === 'stock_exchange';
                const outgoing = activity.outgoingItems?.[0];
                const incoming = activity.incomingItems?.[0];
                const details = isExchange
                  ? `Gave ${outgoing?.qty || 0} ${outgoing?.product_name || 'product'} · received ${incoming?.qty || 0} ${incoming?.product_name || 'product'}`
                  : [
                    activity.cashAmount > 0 ? `${fcfa(activity.cashAmount)} cash` : null,
                    activity.goodsValue > 0 ? `${fcfa(activity.goodsValue)} goods` : null,
                  ].filter(Boolean).join(' + ');
                const activityId = activity.id || String(activity._id);
                return (
                  <View key={activityId} style={[styles.activityItem, index < list.length - 1 && styles.activityItemBorder]}>
                    <View style={styles.activityHeading}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.activityTitle}>{isExchange ? 'Drink exchange' : 'Debt settlement'}{activity.customer_name ? ` · ${activity.customer_name}` : ''}</Text>
                        <Text style={styles.activityMeta}>{fmtDateTime(activity.created_at)}</Text>
                        <Text style={styles.activityDetails}>{details || 'Settlement recorded'}</Text>
                      </View>
                      <Text style={styles.activityAmount}>
                        {isExchange ? `Value ${fcfa(activityValue(activity))}` : fcfa(activityValue(activity))}
                      </Text>
                    </View>
                    {isExchange ? (
                      <View style={styles.activityActions}>
                        <Btn small variant="soft" icon="pencil" title="Edit" onPress={() => startEditExchange(activity)} />
                        <Btn
                          small
                          variant="dangerSoft"
                          icon="trash"
                          title={deletingActivityId === activityId ? 'Deleting…' : 'Delete'}
                          onPress={() => confirmDeleteExchange(activity)}
                          disabled={Boolean(deletingActivityId)}
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </Section>
      </View>

      <KeyboardSheet visible={Boolean(editingActivity)} title="Edit exchange" onClose={() => setEditingActivity(null)} tall>
        <Field label="Customer name (optional)" value={editCustomer} onChangeText={setEditCustomer} placeholder="Name for the exchange record" />
        <ProductPicker title="Drink given to customer" products={products} selected={editOutProductId} onSelect={setEditOutProductId} excludeId={editInProductId} />
        {editExchangeOut ? (
          <QtyStepper
            label={`Quantity given · ${editExchangeOut.name}`}
            sub={`${editExchangeOut.stock + (editingActivity?.outgoingItems?.[0]?.productId === editExchangeOut.id ? editingActivity.outgoingItems[0].qty : 0)} available after reversing this exchange`}
            value={editOutQty}
            onChange={setEditOutQty}
            max={editExchangeOut.stock + (editingActivity?.outgoingItems?.[0]?.productId === editExchangeOut.id ? editingActivity.outgoingItems[0].qty : 0)}
          />
        ) : null}
        <View style={styles.editDivider} />
        <ProductPicker title="Drink received back into stock" products={products} selected={editInProductId} onSelect={setEditInProductId} excludeId={editOutProductId} />
        {editExchangeIn ? (
          <QtyStepper label={`Quantity received · ${editExchangeIn.name}`} value={editInQty} onChange={setEditInQty} />
        ) : null}
        <Btn
          variant="gold"
          icon="checkmark-circle"
          title={savingEdit ? 'Saving…' : 'Save exchange'}
          onPress={saveExchangeEdit}
          disabled={savingEdit || !editExchangeOut || !editExchangeIn || editExchangeOut.id === editExchangeIn.id ||
            editExchangeOutCount <= 0 || editExchangeInCount <= 0 || editExchangeOutCount > (editExchangeOut?.stock || 0) +
              (editingActivity?.outgoingItems?.[0]?.productId === editExchangeOut?.id ? editingActivity.outgoingItems[0].qty : 0)}
          style={{ marginTop: 18 }}
        />
      </KeyboardSheet>
    </ScrollView>
  );
}

const CARD = {
  backgroundColor: '#fff',
  borderRadius: 18,
  borderWidth: 1,
  borderColor: colors.line,
};

const styles = StyleSheet.create({
  heroText: { color: 'rgba(255,255,255,0.78)', fontSize: 13, lineHeight: 19, marginTop: 8 },

  modeSwitch: { flexDirection: 'row', padding: 4, marginBottom: 12, borderRadius: 18, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, gap: 4 },
  modeButton: { flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 14 },
  modeButtonActive: { backgroundColor: colors.forest },
  modeTitle: { color: colors.ink, fontSize: 13, fontWeight: '800' },
  modeSubtitle: { color: colors.faint, fontSize: 10, marginTop: 2 },

  infoBanner: { flexDirection: 'row', alignItems: 'center', gap: 9, padding: 12, borderRadius: 14, backgroundColor: colors.forestTint },
  infoText: { flex: 1, color: colors.forest, fontSize: 12, lineHeight: 17, fontWeight: '600' },

  section: { ...CARD, padding: 14, marginTop: 14 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepNumber: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { color: '#fff', fontSize: 13, fontWeight: '900' },
  stepTitle: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  stepHint: { color: colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  activityList: { borderWidth: 1, borderColor: colors.line, borderRadius: 14, paddingHorizontal: 12, backgroundColor: '#fff' },
  activityItem: { paddingVertical: 12 },
  activityItemBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  activityHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  activityTitle: { color: colors.ink, fontSize: 13, fontWeight: '800' },
  activityMeta: { color: colors.faint, fontSize: 11, marginTop: 3 },
  activityDetails: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 5 },
  activityAmount: { color: colors.forest, fontSize: 12, fontWeight: '800' },
  activityActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 10 },
  historySort: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10, marginBottom: 8 },
  historySortButton: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: colors.line, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: '#fff' },
  historySortButtonActive: { backgroundColor: colors.forest, borderColor: colors.forest },
  historySortLabel: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  historySortLabelActive: { color: '#fff' },
  editDivider: { height: 1, backgroundColor: colors.line, marginTop: 16 },

  fieldHeading: { color: colors.ink, fontSize: 12, fontWeight: '800', marginBottom: 8 },
  divider: { height: 1, backgroundColor: colors.line, marginVertical: 14 },

  initial: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center' },
  initialBig: { width: 42, height: 42, borderRadius: 21 },
  initialText: { color: colors.forest, fontSize: 14, fontWeight: '900' },

  selectedProduct: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, backgroundColor: colors.forestTint, borderWidth: 1, borderColor: colors.forestMid },
  selectedProductName: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  selectedProductMeta: { color: colors.muted, fontSize: 11, marginTop: 3 },
  listBox: { borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff', paddingVertical: 2, marginTop: 8, overflow: 'hidden' },
  resultHint: { color: colors.faint, fontSize: 10, marginTop: 6 },

  chipRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.forestTint, borderWidth: 1, borderColor: colors.line },
  chipText: { color: colors.forest, fontSize: 12, fontWeight: '700' },

  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, padding: 10, paddingLeft: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.line },
  stepperLabel: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  stepperSub: { color: colors.muted, fontSize: 11, marginTop: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.forestTint, borderRadius: 999, padding: 3 },
  stepperBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  stepperValue: { minWidth: 40, textAlign: 'center', color: colors.ink, fontSize: 16, fontWeight: '900' },

  receipt: { ...CARD, padding: 16, backgroundColor: '#fff' },
  receiptEyebrow: { color: colors.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  receiptTotal: { color: colors.forest, fontSize: 30, fontWeight: '900', marginTop: 4 },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: colors.forestTint, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4, backgroundColor: colors.forest },
  progressText: { color: colors.muted, fontSize: 11, marginTop: 6 },
  dashed: { marginVertical: 14, borderTopWidth: 1, borderTopColor: colors.line, borderStyle: 'dashed' },
  summaryLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  summaryLabel: { color: colors.muted, fontSize: 13 },
  summaryValue: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  warn: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 10, padding: 10, borderRadius: 10, backgroundColor: colors.dangerTint },
  warnText: { flex: 1, color: colors.danger, fontSize: 12, fontWeight: '700', lineHeight: 16 },

  moveRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  moveBadge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  moveText: { fontSize: 15, fontWeight: '800' },
});