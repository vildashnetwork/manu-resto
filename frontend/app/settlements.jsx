import React, { useMemo, useRef, useState } from 'react';
import { Alert, Keyboard, ScrollView, Text, View } from 'react-native';
import { Hero, Card, Btn, Chip, Field, SearchBox, Row, Avatar, Empty, useLoad, ScreenShimmer, screenStyle, body } from '../src/components/ui';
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
    <View>
      <Text style={{ color: colors.ink, fontWeight: '700', marginBottom: 8 }}>{title}</Text>
      {chosen ? (
        <Card style={{ marginBottom: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.ink, fontWeight: '800' }}>{chosen.name}</Text>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>{fcfa(chosen.price)} each · {chosen.stock} in stock</Text>
          </View>
          <Btn small variant="soft" title="Change" onPress={() => onSelect('')} />
        </Card>
      ) : (
        <>
          <SearchBox value={query} onChangeText={setQuery} placeholder="Search tracked products" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 12 }}>
            {matches.slice(0, 20).map((product) => (
              <Chip
                key={product.id}
                label={`${product.name} · ${fcfa(product.price)}`}
                onPress={() => { onSelect(product.id); setQuery(''); }}
              />
            ))}
            {matches.length === 0 ? <Text style={{ color: colors.muted }}>No tracked product found.</Text> : null}
          </View>
        </>
      )}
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
        <View style={{ flexDirection: 'row', marginBottom: 14 }}>
          <Chip label="Pay customer debt" icon="cash-outline" active={mode === 'debt'} onPress={() => setMode('debt')} />
          <Chip label="Exchange drinks" icon="swap-horizontal-outline" active={mode === 'exchange'} onPress={() => setMode('exchange')} />
        </View>

        {mode === 'debt' ? (
          <>
            <Card>
              <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 16 }}>Payment by Goods (Stock Exchange)</Text>
              <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 6 }}>
                Apply a customer's existing debt using actual cash, returned stock, or both. Goods value reduces debt but never increases the cash total.
              </Text>
            </Card>
            <Text style={{ color: colors.ink, fontWeight: '700', marginTop: 16, marginBottom: 8 }}>Select customer</Text>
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

            <Field label="Cash received (FCFA)" keyboardType="number-pad" value={cash} onChangeText={(value) => setCash(value.replace(/[^0-9]/g, ''))} placeholder="0" />
            <ProductPicker title="Drink received as payment (optional)" products={products} selected={goodsProductId} onSelect={setGoodsProductId} />
            {goodsProduct ? (
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
                <Field style={{ flex: 1 }} label={`Quantity · ${goodsProduct.name}`} keyboardType="number-pad" value={goodsQty} onChangeText={(value) => setGoodsQty(value.replace(/[^0-9]/g, ''))} />
                <Text style={{ color: colors.forest, fontWeight: '800', marginBottom: 22 }}>{fcfa(goodsValue)}</Text>
              </View>
            ) : null}
            <Card style={{ backgroundColor: colors.forestTint, marginTop: 2 }}>
              <Text style={{ color: colors.ink, fontWeight: '700' }}>Settlement summary</Text>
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
              <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 16 }}>Drink exchange</Text>
              <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 6 }}>
                Record both sides together. The returned drink is added to stock and the drink handed out is deducted.
              </Text>
            </Card>
            <Field label="Customer name (optional)" value={exchangeCustomer} onChangeText={setExchangeCustomer} placeholder="Name for the exchange record" />
            <ProductPicker title="Drink given to customer" products={products} selected={outProductId} onSelect={setOutProductId} excludeId={inProductId} />
            {exchangeOut ? <Field label={`Quantity given · ${exchangeOut.name} (${exchangeOut.stock} available)`} keyboardType="number-pad" value={outQty} onChangeText={(value) => setOutQty(value.replace(/[^0-9]/g, ''))} /> : null}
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
