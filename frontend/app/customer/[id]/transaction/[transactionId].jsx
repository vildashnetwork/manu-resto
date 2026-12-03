import React, { useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Print from 'expo-print';
import { Hero, Card, Btn, Section, Empty, useLoad, ScreenShimmer, screenStyle, body } from '../../../../src/components/ui';
import { getCustomer, getCustomerTransaction } from '../../../../src/api/repo';
import { fcfa, fmtDateTime } from '../../../../src/utils';
import { colors } from '../../../../src/theme';

const LABELS = {
  opening: 'Opening balance',
  credit_sale: 'Credit sale',
  sale: 'Paid sale',
  payment: 'Payment received',
  reversal: 'Reversal',
  adjustment: 'Debt adjustment',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

export default function CustomerTransaction() {
  const { id, transactionId } = useLocalSearchParams();
  const [printing, setPrinting] = useState(false);
  const [data, , loading] = useLoad(async () => {
    const [customer, transaction] = await Promise.all([
      getCustomer(id),
      getCustomerTransaction(id, transactionId),
    ]);
    return { customer, ...transaction };
  }, [id, transactionId]);

  if (loading && !data) return <ScreenShimmer variant="detail" />;
  if (!data?.entry) return <View style={screenStyle} />;

  const { customer, entry, sale, payments = [], activity } = data;
  const rows = sale?.items || activity?.incomingItems || [];
  const outgoing = activity?.outgoingItems || [];
  const label = LABELS[entry.type] || 'Customer transaction';
  const transactionLabel = entry.status === 'cancelled' || sale?.status === 'cancelled' ? 'Cancelled sale' : label;

  async function printTransaction() {
    if (printing) return;
    setPrinting(true);
    try {
      const itemRows = [...rows.map((item) => ({ ...item, direction: 'Received' })), ...outgoing.map((item) => ({ ...item, direction: 'Given' }))]
        .map((item) => `<tr><td>${escapeHtml(item.direction)}</td><td>${escapeHtml(item.product_name)}</td><td>${item.qty}</td><td>${fcfa(item.unit_price)}</td><td>${fcfa(item.line_total)}</td></tr>`)
        .join('');
      const paymentRows = payments
        .map((payment) => `<tr><td>${escapeHtml(payment.method)}</td><td>${fcfa(payment.amount)}</td></tr>`)
        .join('');
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        body{font-family:Arial,sans-serif;color:#1b1f1d;padding:28px}h1{color:#1e3a2b;margin-bottom:4px}
        .muted{color:#6b726d;margin:4px 0 20px}table{width:100%;border-collapse:collapse;margin:12px 0 22px}
        th,td{text-align:left;padding:9px;border-bottom:1px solid #e4dece}th{background:#e8efea}
        .total{font-weight:bold;font-size:18px;margin:12px 0}.note{color:#6b726d}
        </style></head><body><h1>Customer transaction</h1>
        <p class="muted">${escapeHtml(customer.name)} · ${escapeHtml(label)} · ${escapeHtml(fmtDateTime(entry.created_at))}</p>
        ${sale?.receipt_no ? `<p>Receipt: <strong>${escapeHtml(sale.receipt_no)}</strong></p>` : ''}
        ${itemRows ? `<h2>Items</h2><table><thead><tr><th>Movement</th><th>Product</th><th>Qty</th><th>Unit value</th><th>Total</th></tr></thead><tbody>${itemRows}</tbody></table>` : ''}
        ${paymentRows ? `<h2>Payment received</h2><table><thead><tr><th>Method</th><th>Amount</th></tr></thead><tbody>${paymentRows}</tbody></table>` : ''}
        <p class="total">${entry.type === 'sale' ? 'Sale total' : entry.amount > 0 ? 'Debt added' : 'Debt paid'}: ${fcfa(entry.type === 'sale' ? (sale?.total || entry.transaction_amount) : Math.abs(entry.amount))}</p>
        <p>Outstanding balance after transaction: <strong>${fcfa(entry.balance)}</strong></p>
        ${entry.note ? `<p class="note">${escapeHtml(entry.note)}</p>` : ''}
        </body></html>`;
      await Print.printAsync({ html });
    } catch (error) {
      Alert.alert('Cannot print transaction', error.message || String(error));
    } finally {
      setPrinting(false);
    }
  }

  return (
    <ScrollView style={screenStyle} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
      <Hero eyebrow={fmtDateTime(entry.created_at)} title={transactionLabel}>
        <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 14, marginTop: 8 }}>{customer.name}</Text>
        <Text style={{ color: '#fff', fontSize: 25, fontWeight: '800', marginTop: 12 }}>
          {entry.type === 'sale' ? fcfa(sale?.total || entry.transaction_amount) : `${entry.amount > 0 ? '+' : '−'}${fcfa(Math.abs(entry.amount))}`}
        </Text>
        <Text style={{ color: 'rgba(255,255,255,0.75)', marginTop: 3 }}>
          {entry.type === 'sale' ? 'Sale total' : 'Balance change'} · balance after transaction {fcfa(entry.balance)}
        </Text>
      </Hero>
      <View style={body}>
        {sale?.receipt_no ? <Card><Text style={{ color: colors.muted }}>Receipt number</Text><Text style={{ color: colors.ink, fontWeight: '800', marginTop: 4 }}>{sale.receipt_no}</Text></Card> : null}
        {rows.length || outgoing.length ? (
          <Section title={activity?.type === 'stock_exchange' ? 'Exchange items' : 'Items'}>
            <Card>
              {[...rows.map((item) => ({ ...item, movement: activity?.type === 'goods_settlement' ? 'Received as payment' : activity?.type === 'stock_exchange' ? 'Received' : 'Sold' })), ...outgoing.map((item) => ({ ...item, movement: 'Given' }))].map((item, index) => (
                <View key={`${item.product_name}-${index}`} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9, borderBottomWidth: index === rows.length + outgoing.length - 1 ? 0 : 1, borderBottomColor: colors.line }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.ink, fontWeight: '700' }}>{item.product_name}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{item.movement} · {item.qty} × {fcfa(item.unit_price)}</Text>
                  </View>
                  <Text style={{ color: colors.ink, fontWeight: '800' }}>{fcfa(item.line_total)}</Text>
                </View>
              ))}
            </Card>
          </Section>
        ) : null}
        <Section title="Payment details">
          <Card>
            {payments.length ? payments.map((payment, index) => (
              <View key={payment._id || `${payment.method}-${index}`} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9 }}>
                <Text style={{ color: colors.ink }}>{payment.method}</Text>
                <Text style={{ color: colors.ink, fontWeight: '700' }}>{fcfa(payment.amount)}</Text>
              </View>
            )) : <Empty icon="receipt-outline" title="No payment details" hint="This entry does not have individual payment records." />}
            {activity?.goodsValue > 0 ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>Goods received are stock, not cash.</Text> : null}
          </Card>
        </Section>
        {entry.note ? <Card><Text style={{ color: colors.muted }}>{entry.note}</Text></Card> : null}
        <Btn icon="print-outline" title={printing ? 'Preparing print…' : 'Print transaction'} onPress={printTransaction} disabled={printing} style={{ marginTop: 16 }} />
      </View>
    </ScrollView>
  );
}
