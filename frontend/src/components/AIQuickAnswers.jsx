import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getProducts, getReport } from '../api/repo';
import { fcfa, startOfDay } from '../utils';
import { colors, radius } from '../theme';

const ANSWER_TYPES = [
  { id: 'sales', title: 'Sales & cash', question: 'How much did we sell and collect today?', icon: 'cash-outline', color: colors.forest },
  { id: 'debts', title: 'Customer debt', question: 'How much do customers owe us?', icon: 'people-outline', color: colors.danger },
  { id: 'stock', title: 'Stock alerts', question: 'What should we restock?', icon: 'cube-outline', color: colors.warn },
  { id: 'products', title: 'Top sellers', question: 'What sold the most today?', icon: 'trending-up-outline', color: colors.gold },
];

function Metric({ label, value, color = colors.ink }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, { color }]}>{value}</Text>
    </View>
  );
}

function QuickAnswerBody({ type, report, products }) {
  if (type === 'sales') {
    return (
      <View>
        <Text style={styles.answerIntro}>Today’s recorded sales and money movement, shown separately.</Text>
        <View style={styles.metricGrid}>
          <Metric label="Total sales" value={fcfa(report.totalSales)} color={colors.forest} />
          <Metric label="Cash collected" value={fcfa(report.cashCollected)} color={colors.ok} />
          <Metric label="Goods received · not cash" value={fcfa(report.goodsReceived)} color={colors.gold} />
          <Metric label="Sales on credit" value={fcfa(report.creditSales)} color={colors.warn} />
          <Metric label="Cash expenses" value={fcfa(report.cashExpenses)} color={colors.danger} />
          <Metric label="Sales recorded" value={String(report.salesCount || 0)} />
        </View>
        <Text style={styles.note}>Cash collected includes cash payments and cash repayments. Goods received are inventory, not cash.</Text>
      </View>
    );
  }

  if (type === 'debts') {
    return (
      <View>
        <Text style={styles.answerIntro}>Current open customer balances, not just today’s transactions.</Text>
        <View style={styles.debtHighlight}>
          <Text style={styles.debtAmount}>{fcfa(report.outstandingDebt)}</Text>
          <Text style={styles.debtCaption}>owed by {report.debtorCount || 0} {(report.debtorCount || 0) === 1 ? 'customer' : 'customers'}</Text>
        </View>
        <Text style={styles.note}>This is outstanding debt, not cash collected. Open Customers to view each balance and payment history.</Text>
      </View>
    );
  }

  if (type === 'stock') {
    const tracked = products.filter((product) => product.tracked);
    const low = tracked.filter((product) => product.low_stock_threshold > 0 && product.stock <= product.low_stock_threshold);
    const out = tracked.filter((product) => product.stock <= 0);
    return (
      <View>
        <View style={styles.metricGrid}>
          <Metric label="Low or at threshold" value={String(low.length)} color={colors.warn} />
          <Metric label="Out of stock" value={String(out.length)} color={colors.danger} />
        </View>
        {low.length ? (
          <View style={styles.answerList}>
            {low.slice(0, 12).map((product) => (
              <View key={product.id} style={styles.answerRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{product.name}</Text>
                  <Text style={styles.rowSub}>{product.stock <= 0 ? 'Out of stock' : `Restock threshold: ${product.low_stock_threshold}`}</Text>
                </View>
                <Text style={[styles.rowValue, { color: product.stock <= 0 ? colors.danger : colors.warn }]}>{product.stock} left</Text>
              </View>
            ))}
            {low.length > 12 ? <Text style={styles.note}>And {low.length - 12} more items. Check Stock for the full list.</Text> : null}
          </View>
        ) : (
          <Text style={styles.emptyAnswer}>No tracked products are currently at or below their restock threshold.</Text>
        )}
      </View>
    );
  }

  const topProducts = Array.isArray(report.topProducts) ? report.topProducts.slice(0, 6) : [];
  const maxQty = Math.max(1, ...topProducts.map((product) => Number(product.qty) || 0));
  return topProducts.length ? (
    <View>
      <Text style={styles.answerIntro}>Products ranked by units sold today.</Text>
      {topProducts.map((product, index) => (
        <View key={product.name} style={styles.productBarRow}>
          <View style={styles.productBarHeading}>
            <Text style={styles.rowTitle} numberOfLines={1}>{index + 1}. {product.name}</Text>
            <Text style={styles.rowValue}>{product.qty} sold</Text>
          </View>
          <View style={styles.barTrack}>
            <View style={[styles.barFill, { width: `${Math.max(4, (Number(product.qty) / maxQty) * 100)}%` }]} />
          </View>
          <Text style={styles.rowSub}>{fcfa(product.revenue)} in sales</Text>
        </View>
      ))}
    </View>
  ) : (
    <Text style={styles.emptyAnswer}>No completed sales have been recorded today yet.</Text>
  );
}

export default function AIQuickAnswers({ visible, onClose }) {
  const [selected, setSelected] = useState('sales');
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [report, products] = await Promise.all([
        getReport(startOfDay(), Date.now()),
        getProducts(),
      ]);
      setSnapshot({ report, products });
    } catch (loadError) {
      setError(loadError.message || String(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) loadSnapshot();
  }, [visible, loadSnapshot]);

  const selectedAnswer = ANSWER_TYPES.find((answer) => answer.id === selected) || ANSWER_TYPES[0];
  const report = snapshot?.report;
  const products = snapshot?.products || [];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerIcon}><Ionicons name="flash" size={18} color={colors.forest} /></View>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>MANUAI · QUICK ANSWERS</Text>
              <Text style={styles.title}>Business answers, instantly</Text>
              <Text style={styles.subtitle}>Live records · no AI credits used</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close quick answers" style={styles.closeButton}>
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <View style={styles.questionGrid}>
              {ANSWER_TYPES.map((answer) => {
                const active = selected === answer.id;
                return (
                  <Pressable
                    key={answer.id}
                    onPress={() => setSelected(answer.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[styles.questionCard, active && styles.questionCardSelected]}
                  >
                    <Ionicons name={answer.icon} size={19} color={active ? '#fff' : answer.color} />
                    <Text style={[styles.questionTitle, active && styles.questionTitleSelected]}>{answer.title}</Text>
                    <Text numberOfLines={2} style={[styles.questionText, active && styles.questionTextSelected]}>{answer.question}</Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.answerCard}>
              <View style={styles.answerHeader}>
                <View style={[styles.answerIcon, { backgroundColor: `${selectedAnswer.color}18` }]}>
                  <Ionicons name={selectedAnswer.icon} size={18} color={selectedAnswer.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.answerTitle}>{selectedAnswer.title}</Text>
                  <Text style={styles.answerDate}>Today · refreshed from your records</Text>
                </View>
                <Pressable onPress={loadSnapshot} disabled={loading} accessibilityLabel="Refresh quick answers" hitSlop={8} style={styles.refreshButton}>
                  {loading
                    ? <ActivityIndicator size="small" color={colors.forest} />
                    : <Ionicons name="refresh-outline" size={18} color={colors.forest} />}
                </Pressable>
              </View>

              {loading && !snapshot ? (
                <View style={styles.loadingState}><ActivityIndicator color={colors.forest} /><Text style={styles.emptyAnswer}>Loading today’s business data…</Text></View>
              ) : error && !snapshot ? (
                <View style={styles.errorState}>
                  <Text style={styles.errorText}>{error}</Text>
                  <Pressable onPress={loadSnapshot} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>
                </View>
              ) : report ? (
                <QuickAnswerBody type={selected} report={report} products={products} />
              ) : null}
            </View>
            <Text style={styles.footerNote}>These summaries read your business records directly. Ask ManuAI for explanations or deeper analysis when a provider is available.</Text>
          </ScrollView>
        </View>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Dismiss quick answers" />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 14, backgroundColor: 'rgba(20,42,30,0.42)' },
  sheet: { width: '100%', maxWidth: 560, maxHeight: '90%', borderRadius: 22, backgroundColor: '#fff', overflow: 'hidden', zIndex: 1 },
  scrim: { ...StyleSheet.absoluteFillObject },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 17, paddingTop: 18, paddingBottom: 15, borderBottomWidth: 1, borderBottomColor: colors.line },
  headerIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center', marginRight: 11 },
  headerCopy: { flex: 1 },
  eyebrow: { color: colors.forestMid, fontSize: 9, fontWeight: '900', letterSpacing: 1 },
  title: { color: colors.ink, fontSize: 18, fontWeight: '900', marginTop: 2 },
  subtitle: { color: colors.muted, fontSize: 11, marginTop: 3 },
  closeButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: '#F3F4F2' },
  content: { padding: 14, paddingBottom: 20 },
  questionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  questionCard: { width: '48%', minHeight: 94, flexGrow: 1, padding: 11, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: '#fff' },
  questionCardSelected: { backgroundColor: colors.forest, borderColor: colors.forest },
  questionTitle: { color: colors.ink, fontSize: 12, fontWeight: '900', marginTop: 6 },
  questionTitleSelected: { color: '#fff' },
  questionText: { color: colors.muted, fontSize: 10, lineHeight: 14, marginTop: 3 },
  questionTextSelected: { color: 'rgba(255,255,255,0.82)' },
  answerCard: { padding: 13, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff' },
  answerHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  answerIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  answerTitle: { color: colors.ink, fontSize: 15, fontWeight: '900' },
  answerDate: { color: colors.faint, fontSize: 10, marginTop: 2 },
  refreshButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: colors.forestTint },
  answerIntro: { color: colors.muted, fontSize: 12, lineHeight: 18, marginBottom: 10 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { width: '48%', flexGrow: 1, minHeight: 62, padding: 10, backgroundColor: '#F7F8F6', borderRadius: radius.sm },
  metricLabel: { color: colors.muted, fontSize: 10, lineHeight: 14 },
  metricValue: { fontSize: 14, lineHeight: 19, fontWeight: '900', marginTop: 5 },
  note: { color: colors.muted, fontSize: 10, lineHeight: 15, marginTop: 10 },
  debtHighlight: { backgroundColor: colors.dangerTint, borderRadius: radius.md, padding: 15, alignItems: 'center' },
  debtAmount: { color: colors.danger, fontSize: 25, fontWeight: '900' },
  debtCaption: { color: colors.muted, fontSize: 12, marginTop: 3 },
  answerList: { marginTop: 9 },
  answerRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.line },
  rowTitle: { color: colors.ink, fontSize: 12, fontWeight: '800' },
  rowSub: { color: colors.muted, fontSize: 10, marginTop: 3 },
  rowValue: { color: colors.forest, fontSize: 11, fontWeight: '900', marginLeft: 8 },
  productBarRow: { marginTop: 12 },
  productBarHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  barTrack: { height: 7, borderRadius: 5, backgroundColor: colors.forestTint, marginTop: 6, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: colors.forest, borderRadius: 5 },
  emptyAnswer: { color: colors.muted, fontSize: 12, lineHeight: 18, paddingVertical: 10 },
  loadingState: { alignItems: 'center', paddingVertical: 14 },
  errorState: { padding: 10, borderRadius: radius.sm, backgroundColor: colors.dangerTint },
  errorText: { color: colors.danger, fontSize: 12, lineHeight: 17 },
  retryButton: { alignSelf: 'flex-start', marginTop: 9, paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.sm, backgroundColor: colors.forest },
  retryText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  footerNote: { color: colors.faint, fontSize: 10, lineHeight: 15, textAlign: 'center', paddingHorizontal: 12, paddingTop: 12 },
});
