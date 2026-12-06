import React, { useMemo, useRef, useState } from 'react';
import { Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Hero, Card, Btn, Field, SearchBox, Row, Avatar, Empty, useLoad, ScreenShimmer, screenStyle, body } from '../src/components/ui';
import { createStockExchange, getCustomers, getProducts, recordGoodsSettlement } from '../src/api/repo';
import { fcfa, parseAmount, uid } from '../src/utils';
import { colors } from '../src/theme';

function ProductPicker({ title, products, selected, onSelect, excludeId }) {
  const [query, setQuery] = useState('');
  const matches = products.filter((product) =>
    product.id !== excludeId && product.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const chosen = products.find((product) => product.id === selected);
  return (
    <View style={{ marginTop: 16 }}>
      <Text style={styles.fieldHeading}>{title}</Text>
      {chosen ? (
        <Card style={styles.selectedProduct}>
          <View style={styles.selectedProductIcon}><Text style={styles.selectedProductInitial}>{chosen.name.slice(0, 1).toUpperCase()}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.selectedProductName}>{chosen.name}</Text>
            <Text style={styles.selectedProductMeta}>{fcfa(chosen.price)} each · {chosen.stock} in stock</Text>
          </View>
          <Btn small variant="soft" title="Change" onPress={() => { onSelect(''); setQuery(''); }} />
        </Card>
      ) : (
        <>
          <SearchBox value={query} onChangeText={setQuery} placeholder="Search tracked products" />
          <Card style={styles.productResults}>
            {matches.slice(0, 6).map((product, index, list) => (
              <Row
                key={product.id}
                last={index === list.length - 1}
                leading={<View style={styles.productIcon}><Text style={styles.productInitial}>{product.name.slice(0, 1).toUpperCase()}</Text></View>}
                left={product.name}
                sub={`${product.stock} in stock`}
                right={fcfa(product.price)}
                onPress={() => { onSelect(product.id); setQuery(''); }}
              />
            ))}
            {matches.length === 0 ? <Empty icon="search-outline" title="No product found" hint="Try another product name." /> : null}
          </Card>
          {matches.length > 6 ? <Text style={styles.resultHint}>Showing 6 of {matches.length} matches. Refine your search to see another.</Text> : null}
        </>
      )}
    </View>
  );
}

function StepHeading({ number, title, hint }) {
  return (
    <View style={styles.stepHeading}>
      <View style={styles.stepNumber}><Text style={styles.stepNumberText}>{number}</Text></View>
      <View style={{ flex: 1 }}>
        <Text style={styles.stepTitle}>{title}</Text>
        {hint ? <Text style={styles.stepHint}>{hint}</Text> : null}
      </View>
    </View>
  );
}

export default function Settlements() {
  const [data, reload, loading] = useLoad(async () => {
    const [products, customers] = await Promise.all([getProducts(), getCustomers()]);
    return { products: products.filter((product) => product.tracked), customers };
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
  const keyRef = useRef(uid());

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
  const matchingCustomers = useMemo(() => customers.filter((item) =>
    (item.name + ' ' + (item.phone || '') + ' ' + (item.code || '')).toLowerCase().includes(customerSearch.trim().toLowerCase())
  ), [customers, customerSearch]);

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

  if (loading && !data) return <ScreenShimmer variant="detail" />;

  return (
    <ScrollView style={screenStyle} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
      <Hero eyebrow="Cash, customer debt & inventory" title="Settlements & exchanges">
        <Text style={{ color: 'rgba(255,255,255,0.78)', fontSize: 13, lineHeight: 19, marginTop: 8 }}>
          Record money and goods separately, or track one drink exchanged for another.
        </Text>
      </Hero>
      <View style={body}>
        <View style={styles.modeSwitch}>
          <Pressable onPress={() => setMode('debt')} style={[styles.modeButton, mode === 'debt' && styles.modeButtonActive]}>
            <Text style={[styles.modeTitle, mode === 'debt' && styles.modeTitleActive]}>Debt payment</Text>
            <Text style={[styles.modeSubtitle, mode === 'debt' && styles.modeSubtitleActive]}>Cash + returned goods</Text>
          </Pressable>
          <Pressable onPress={() => setMode('exchange')} style={[styles.modeButton, mode === 'exchange' && styles.modeButtonActive]}>
            <Text style={[styles.modeTitle, mode === 'exchange' && styles.modeTitleActive]}>Drink exchange</Text>
            <Text style={[styles.modeSubtitle, mode === 'exchange' && styles.modeSubtitleActive]}>Swap one stock item</Text>
          </Pressable>
        </View>

        {mode === 'debt' ? (
          <>
            <Card>
              <View style={styles.introTitleRow}>
                <View style={[styles.introIcon, { backgroundColor: colors.forestTint }]}><Text style={styles.introEmoji}>₣</Text></View>
                <Text style={styles.introTitle}>Settle an existing customer bill</Text>
              </View>
              <Text style={styles.introText}>
                Apply a customer's existing debt using actual cash, returned stock, or both. Goods value reduces debt but never increases the cash total.
              </Text>
            </Card>
            <StepHeading number="01" title="Choose the customer" hint="Only customers with an outstanding balance are listed." />
            {customer ? (
              <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                  <Avatar name={customer.name} />
                  <View style={{ marginLeft: 10 }}>
                    <Text style={{ color: colors.ink, fontWeight: '800' }}>{customer.name}</Text>
                    <Text style={{ color: colors.danger, fontSize: 12, marginTop: 2 }}>Owes {fcfa(customer.balance)}</Text>
                  </View>
                </View>
                <Btn small variant="soft" title="Change" onPress={() => setCustomerId('')} />
              </Card>
            ) : (
              <>
                <SearchBox value={customerSearch} onChangeText={setCustomerSearch} placeholder="Find customer by name, phone or code" />
                <Card style={{ paddingVertical: 2, marginBottom: 12 }}>
                  {matchingCustomers.filter((item) => item.balance > 0).slice(0, 12).map((item, index, list) => (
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
                </Card>
              </>
            )}

            <StepHeading number="02" title="Enter what was received" hint="Cash and returned products are recorded separately." />
            <Field label="Cash received (FCFA)" keyboardType="number-pad" value={cash} onChangeText={(value) => setCash(value.replace(/[^0-9]/g, ''))} placeholder="0" />
            <ProductPicker title="Drink received as payment (optional)" products={products} selected={goodsProductId} onSelect={setGoodsProductId} />
            {goodsProduct ? (
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
                <Field style={{ flex: 1 }} label={`Quantity · ${goodsProduct.name}`} keyboardType="number-pad" value={goodsQty} onChangeText={(value) => setGoodsQty(value.replace(/[^0-9]/g, ''))} />
                <Text style={{ color: colors.forest, fontWeight: '800', marginBottom: 22 }}>{fcfa(goodsValue)}</Text>
              </View>
            ) : null}
            <StepHeading number="03" title="Review before saving" hint="Confirm the debt applied and cash actually received." />
            <Card style={{ backgroundColor: colors.forestTint, marginTop: 2 }}>
              <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 15 }}>Settlement summary</Text>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 }}>
                <Text style={{ color: colors.muted }}>Cash collected</Text><Text style={{ color: colors.ink, fontWeight: '700' }}>{fcfa(cashAmount)}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
                <Text style={{ color: colors.muted }}>Goods received (not cash)</Text><Text style={{ color: colors.ink, fontWeight: '700' }}>{fcfa(goodsValue)}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 9, paddingTop: 9, borderTopWidth: 1, borderTopColor: colors.line }}>
                <Text style={{ color: colors.ink, fontWeight: '800' }}>Applied to debt</Text><Text style={{ color: colors.forest, fontWeight: '900' }}>{fcfa(amountApplied)}</Text>
              </View>
              {customer ? <Text style={{ color: amountApplied > customer.balance ? colors.danger : colors.muted, marginTop: 7 }}>Balance after payment: {fcfa(Math.max(0, customer.balance - amountApplied))}</Text> : null}
              {customer && amountApplied > customer.balance ? <Text style={{ color: colors.danger, fontWeight: '700', marginTop: 5 }}>Cash plus goods cannot exceed the outstanding balance.</Text> : null}
            </Card>
            <Btn
              variant="gold"
              icon="checkmark-circle"
              title={busy ? 'Recording…' : 'Record payment'}
              onPress={submitDebtSettlement}
              disabled={busy || !customer || amountApplied <= 0 || amountApplied > (customer?.balance || 0) || (goodsProduct && goodsCount <= 0)}
              style={{ marginTop: 14 }}
            />
          </>
        ) : (
          <>
            <Card>
              <View style={styles.introTitleRow}>
                <View style={[styles.introIcon, { backgroundColor: colors.goldTint }]}><Text style={styles.introEmoji}>↔</Text></View>
                <Text style={styles.introTitle}>Exchange one drink for another</Text>
              </View>
              <Text style={styles.introText}>
                Record both sides together. The returned drink is added to stock and the drink handed out is deducted.
              </Text>
            </Card>
            <StepHeading number="01" title="Add exchange details" hint="Customer name is optional and appears in stock history." />
            <Field label="Customer name (optional)" value={exchangeCustomer} onChangeText={setExchangeCustomer} placeholder="Name for the exchange record" />
            <StepHeading number="02" title="Choose what leaves stock" />
            <ProductPicker title="Drink given to customer" products={products} selected={outProductId} onSelect={setOutProductId} excludeId={inProductId} />
            {exchangeOut ? <Field label={`Quantity given · ${exchangeOut.name} (${exchangeOut.stock} available)`} keyboardType="number-pad" value={outQty} onChangeText={(value) => setOutQty(value.replace(/[^0-9]/g, ''))} /> : null}
            <StepHeading number="03" title="Choose what comes back" />
            <ProductPicker title="Drink received back into stock" products={products} selected={inProductId} onSelect={setInProductId} excludeId={outProductId} />
            {exchangeIn ? <Field label={`Quantity received · ${exchangeIn.name}`} keyboardType="number-pad" value={inQty} onChangeText={(value) => setInQty(value.replace(/[^0-9]/g, ''))} /> : null}
            {exchangeOut && exchangeIn ? (
              <Card style={{ backgroundColor: colors.forestTint }}>
                <Text style={{ color: colors.ink, fontWeight: '800' }}>Stock movement</Text>
                <Text style={{ color: colors.danger, marginTop: 7 }}>−{exchangeOutCount} {exchangeOut.name}</Text>
                <Text style={{ color: colors.ok, marginTop: 4 }}>+{exchangeInCount} {exchangeIn.name}</Text>
              </Card>
            ) : null}
            <Btn
              variant="gold"
              icon="swap-horizontal"
              title={busy ? 'Recording…' : 'Record exchange'}
              onPress={submitExchange}
              disabled={busy || !exchangeOut || !exchangeIn || exchangeOut.id === exchangeIn.id || exchangeOutCount <= 0 || exchangeInCount <= 0 || exchangeOutCount > (exchangeOut?.stock || 0)}
              style={{ marginTop: 14 }}
            />
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  modeSwitch: { flexDirection: 'row', padding: 4, marginBottom: 14, borderRadius: 16, backgroundColor: '#E8E7DF', gap: 5 },
  modeButton: { flex: 1, minHeight: 58, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12 },
  modeButtonActive: { backgroundColor: colors.forest, shadowColor: colors.forestDark, shadowOpacity: 0.15, shadowRadius: 5, elevation: 2 },
  modeTitle: { color: colors.muted, fontSize: 13, fontWeight: '800', textAlign: 'center' },
  modeTitleActive: { color: '#fff' },
  modeSubtitle: { color: colors.faint, fontSize: 10, textAlign: 'center', marginTop: 3 },
  modeSubtitleActive: { color: 'rgba(255,255,255,0.75)' },
  introTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  introIcon: { width: 35, height: 35, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  introEmoji: { color: colors.forest, fontSize: 18, fontWeight: '900' },
  introTitle: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '900' },
  introText: { color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 9 },
  stepHeading: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 19, marginBottom: 9 },
  stepNumber: { width: 30, height: 30, borderRadius: 10, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { color: colors.goldTint, fontSize: 10, fontWeight: '900' },
  stepTitle: { color: colors.ink, fontSize: 14, fontWeight: '900' },
  stepHint: { color: colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  fieldHeading: { color: colors.ink, fontSize: 12, fontWeight: '800', marginBottom: 8 },
  selectedProduct: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, marginBottom: 4, borderColor: colors.forestMid, borderWidth: 1 },
  selectedProductIcon: { width: 39, height: 39, borderRadius: 13, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center' },
  selectedProductInitial: { color: colors.forest, fontSize: 16, fontWeight: '900' },
  selectedProductName: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  selectedProductMeta: { color: colors.muted, fontSize: 11, marginTop: 3 },
  productResults: { paddingVertical: 2, marginBottom: 5 },
  productIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center' },
  productInitial: { color: colors.forest, fontSize: 14, fontWeight: '900' },
  resultHint: { color: colors.faint, fontSize: 10, marginBottom: 8 },
});
