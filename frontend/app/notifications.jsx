import React, { useCallback, useContext, useMemo, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Btn, Card, Empty, Pill, SearchBox, screenStyle } from '../src/components/ui';
import { NotificationContext, RefreshContext } from '../src/components/AppNavigation';
import { getNotifications, markAllNotificationsRead, markNotificationRead } from '../src/api/repo';
import EmailHtmlPreview from '../src/components/EmailHtmlPreview';
import { fmtDateTime } from '../src/utils';
import { colors, radius } from '../src/theme';

const iconForType = {
  urgentDebt: 'alert-circle-outline',
  outOfStock: 'cube-outline',
  lowStock: 'warning-outline',
  creditDebt: 'person-outline',
  customerPayments: 'cash-outline',
  sales: 'cart-outline',
  stock: 'swap-vertical-outline',
  expenses: 'wallet-outline',
  dailySummary: 'bar-chart-outline',
  test: 'mail-outline',
};

const labelForType = {
  urgentDebt: 'Urgent debt',
  outOfStock: 'Out of stock',
  lowStock: 'Low stock',
  creditDebt: 'Credit debt',
  customerPayments: 'Payments',
  sales: 'Sales',
  stock: 'Stock',
  expenses: 'Expenses',
  dailySummary: 'Daily summary',
  test: 'Test',
};

const STATUS_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'sent', label: 'Sent' },
  { key: 'failed', label: 'Failed' },
];

const RANGE_FILTERS = [
  { key: 'all', label: 'Any time' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
];

function toMillis(value) {
  if (typeof value === 'number') return value;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function rangeStart(range) {
  const now = new Date();
  if (range === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (range === '7d') return Date.now() - 7 * 86400000;
  if (range === '30d') return Date.now() - 30 * 86400000;
  return 0;
}

function FilterChip({ label, count, active, onPress, icon }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: active }} style={[styles.chip, active && styles.chipActive]}>
      {icon ? <Ionicons name={icon} size={14} color={active ? '#fff' : colors.forest} /> : null}
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
      {count !== undefined ? (
        <View style={[styles.chipCount, active && { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
          <Text style={[styles.chipCountText, active && { color: '#fff' }]}>{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function EmailPreview({ notification }) {
  const lines = String(notification.message || '').split(/\r?\n/);
  return (
    <View style={styles.emailPaper}>
      <View style={styles.emailBrand}>
        <Text style={styles.emailBrandTitle}>Manu's Resto</Text>
        <Text style={styles.emailBrandCaption}>MANAGER NOTIFICATION</Text>
      </View>
      <View style={styles.emailContent}>
        <Text style={styles.emailSubject}>{notification.subject}</Text>
        {lines.map((line, index) => {
          const value = line.trim();
          if (!value) return <View key={`space-${index}`} style={{ height: 8 }} />;
          if (/^[•*-]\s+/.test(value)) {
            return (
              <Text key={`line-${index}`} style={styles.emailBullet}>
                {'•  '}{value.replace(/^[•*-]\s+/, '')}
              </Text>
            );
          }
          const separator = value.indexOf(':');
          if (separator > 0) {
            return (
              <View key={`line-${index}`} style={styles.emailFact}>
                <Text style={styles.emailFactLabel}>{value.slice(0, separator).trim()}</Text>
                <Text style={styles.emailFactValue}>{value.slice(separator + 1).trim()}</Text>
              </View>
            );
          }
          return <Text key={`line-${index}`} selectable style={styles.emailParagraph}>{value}</Text>;
        })}
      </View>
      <Text style={styles.emailFooter}>Automated update from Manu's Resto Manager</Text>
    </View>
  );
}

export default function Notifications() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState({});
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [rangeFilter, setRangeFilter] = useState('all');
  const [moreOpen, setMoreOpen] = useState(false);
  const { refreshUnreadCount } = useContext(NotificationContext);
  const { registerRefresh, unregisterRefresh } = useContext(RefreshContext);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await getNotifications());
    } catch (loadError) {
      setError(loadError.message || String(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    registerRefresh(loadNotifications);
    void loadNotifications();
    const timer = setInterval(() => { void loadNotifications(); }, 30_000);
    return () => {
      clearInterval(timer);
      unregisterRefresh(loadNotifications);
    };
  }, [loadNotifications, registerRefresh, unregisterRefresh]));

  const notifications = data?.notifications || [];
  const unreadCount = data?.unreadCount || 0;

  // Counts for the status chips (always based on the full list).
  const statusCounts = useMemo(() => ({
    all: notifications.length,
    unread: notifications.filter((item) => !item.readAt).length,
    sent: notifications.filter((item) => item.status === 'sent').length,
    failed: notifications.filter((item) => item.status === 'failed').length,
  }), [notifications]);

  // Only offer types that actually exist in the history.
  const typeOptions = useMemo(() => {
    const counts = {};
    notifications.forEach((item) => { counts[item.type] = (counts[item.type] || 0) + 1; });
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a]).map((key) => ({ key, count: counts[key] }));
  }, [notifications]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const since = rangeStart(rangeFilter);
    return notifications.filter((item) => {
      if (statusFilter === 'unread' && item.readAt) return false;
      if (statusFilter === 'sent' && item.status !== 'sent') return false;
      if (statusFilter === 'failed' && item.status !== 'failed') return false;
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (since && toMillis(item.created_at) < since) return false;
      if (needle) {
        const haystack = `${item.subject || ''} ${item.message || ''} ${item.recipient || ''}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [notifications, query, statusFilter, typeFilter, rangeFilter]);

  const advancedCount = (typeFilter !== 'all' ? 1 : 0) + (rangeFilter !== 'all' ? 1 : 0);
  const activeFilterCount = advancedCount + (statusFilter !== 'all' ? 1 : 0) + (query.trim() ? 1 : 0);

  function clearFilters() {
    setQuery('');
    setStatusFilter('all');
    setTypeFilter('all');
    setRangeFilter('all');
  }

  async function toggleNotification(notification) {
    const shouldOpen = !opened[notification.id];
    setOpened((current) => ({ ...current, [notification.id]: shouldOpen }));
    if (!shouldOpen || notification.readAt) return;
    try {
      const updated = await markNotificationRead(notification.id);
      setData((current) => current && ({
        ...current,
        unreadCount: Math.max(0, current.unreadCount - 1),
        notifications: current.notifications.map((item) => item.id === notification.id ? updated : item),
      }));
      await refreshUnreadCount();
    } catch (readError) {
      setError(readError.message || String(readError));
      setOpened((current) => ({ ...current, [notification.id]: false }));
    }
  }

  async function markAllRead() {
    if (busy || unreadCount === 0) return;
    setBusy(true);
    try {
      await markAllNotificationsRead();
      const readAt = Date.now();
      setData((current) => current && ({
        ...current,
        unreadCount: 0,
        notifications: current.notifications.map((item) => item.readAt ? item : { ...item, readAt }),
      }));
      await refreshUnreadCount();
    } catch (readError) {
      setError(readError.message || String(readError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      style={screenStyle}
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.heading}>
        <View style={styles.headingIcon}><Ionicons name="mail-unread-outline" size={23} color={colors.forest} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Email inbox</Text>
          <Text style={styles.subtitle}>Sent notification history and full message details</Text>
        </View>
      </View>

      <View style={styles.summaryRow}>
        <View style={styles.summaryCard}>
          <Text style={styles.summaryValue}>{loading && !data ? '—' : notifications.length}</Text>
          <Text style={styles.summaryLabel}>Messages</Text>
        </View>
        <View style={styles.summaryCard}>
          <Text style={[styles.summaryValue, unreadCount > 0 && { color: colors.gold }]}>{unreadCount}</Text>
          <Text style={styles.summaryLabel}>Unread</Text>
        </View>
        <Pressable onPress={loadNotifications} style={styles.refreshCard} accessibilityRole="button" accessibilityLabel="Refresh email history">
          {loading ? <ActivityIndicator size="small" color={colors.forest} /> : <Ionicons name="refresh-outline" size={19} color={colors.forest} />}
          <Text style={styles.refreshLabel}>Refresh</Text>
        </Pressable>
      </View>

      {/* Filters */}
      <SearchBox value={query} onChangeText={setQuery} placeholder="Search subject, message or recipient" />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chipRow}>
        {STATUS_FILTERS.map((item) => (
          <FilterChip
            key={item.key}
            label={item.label}
            count={statusCounts[item.key]}
            active={statusFilter === item.key}
            onPress={() => { Keyboard.dismiss(); setStatusFilter(item.key); }}
          />
        ))}
        <Pressable onPress={() => setMoreOpen((open) => !open)} accessibilityRole="button" accessibilityState={{ expanded: moreOpen }} style={[styles.moreButton, (moreOpen || advancedCount > 0) && styles.moreButtonOn]}>
          <Ionicons name="options-outline" size={16} color={colors.forest} />
          <Text style={styles.moreText}>Filters{advancedCount > 0 ? ` · ${advancedCount}` : ''}</Text>
          <Ionicons name={moreOpen ? 'chevron-up' : 'chevron-down'} size={14} color={colors.forest} />
        </Pressable>
      </ScrollView>

      {moreOpen ? (
        <View style={styles.morePanel}>
          <Text style={styles.panelLabel}>DATE</Text>
          <View style={styles.wrapRow}>
            {RANGE_FILTERS.map((item) => (
              <FilterChip key={item.key} label={item.label} active={rangeFilter === item.key} onPress={() => setRangeFilter(item.key)} />
            ))}
          </View>

          <Text style={[styles.panelLabel, { marginTop: 14 }]}>TYPE</Text>
          <View style={styles.wrapRow}>
            <FilterChip label="All types" active={typeFilter === 'all'} onPress={() => setTypeFilter('all')} />
            {typeOptions.map((item) => (
              <FilterChip
                key={item.key}
                icon={iconForType[item.key] || 'mail-outline'}
                label={labelForType[item.key] || item.key}
                count={item.count}
                active={typeFilter === item.key}
                onPress={() => setTypeFilter(item.key)}
              />
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.listHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.sectionTitle}>Recent emails</Text>
          <Text style={styles.sectionSubtitle}>
            {activeFilterCount > 0
              ? `Showing ${filtered.length} of ${notifications.length} emails`
              : 'Opening an email marks it as read.'}
          </Text>
        </View>
        {activeFilterCount > 0 ? (
          <Pressable onPress={clearFilters} hitSlop={8} style={styles.clearButton} accessibilityRole="button">
            <Ionicons name="close-circle" size={15} color={colors.muted} />
            <Text style={styles.clearText}>Clear</Text>
          </Pressable>
        ) : null}
        <Btn small variant="soft" icon="checkmark-done-outline" title={busy ? 'Saving…' : 'Read all'} onPress={markAllRead} disabled={busy || unreadCount === 0} />
      </View>

      {error ? (
        <Card style={styles.errorCard}>
          <View style={styles.errorRow}>
            <Ionicons name="cloud-offline-outline" size={20} color={colors.danger} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
          <Btn small title="Try again" icon="refresh-outline" onPress={loadNotifications} style={{ alignSelf: 'flex-start', marginTop: 10 }} />
        </Card>
      ) : null}

      {loading && !data ? (
        <Card style={styles.emptyCard}><ActivityIndicator color={colors.forest} /><Text style={styles.loadingText}>Loading email history…</Text></Card>
      ) : notifications.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Empty
            icon="mail-open-outline"
            title={error ? 'Email history is unavailable' : 'No email history yet'}
            hint={error ? 'Check your connection and retry. New emails are saved here after the backend records them.' : 'Emails sent after notification history was enabled will appear here.'}
          />
        </Card>
      ) : filtered.length === 0 ? (
        <Card style={styles.emptyCard}>
          <Empty icon="funnel-outline" title="No emails match these filters" hint="Try a different search or clear the filters to see everything." />
          <Btn small variant="soft" icon="close-circle-outline" title="Clear filters" onPress={clearFilters} style={{ marginTop: 6 }} />
        </Card>
      ) : filtered.map((notification) => {
        const expanded = Boolean(opened[notification.id]);
        const failed = notification.status === 'failed';
        const statusLabel = failed ? 'Failed' : notification.status === 'sending' ? 'Sending' : 'Sent';
        return (
          <Card key={notification.id} style={[styles.notificationCard, !notification.readAt && styles.unreadCard]}>
            <Pressable
              onPress={() => toggleNotification(notification)}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              style={({ pressed }) => [styles.notificationTop, pressed && { opacity: 0.8 }]}
            >
              <View style={[styles.typeIcon, { backgroundColor: failed ? colors.dangerTint : colors.forestTint }]}>
                <Ionicons name={iconForType[notification.type] || 'mail-outline'} size={20} color={failed ? colors.danger : colors.forest} />
              </View>
              <View style={styles.messageSummary}>
                <View style={styles.subjectRow}>
                  <Text style={styles.subject} numberOfLines={2}>{notification.subject}</Text>
                  <Pill label={statusLabel} tone={failed ? 'danger' : notification.status === 'sent' ? 'ok' : 'warn'} />
                </View>
                <Text style={styles.preview} numberOfLines={2}>{notification.message}</Text>
                <Text style={styles.metadata}>{fmtDateTime(notification.created_at)} · To: {notification.recipient}</Text>
              </View>
              {!notification.readAt ? <View style={styles.unreadDot} /> : null}
            </Pressable>
            {expanded ? (
              <View style={styles.detail}>
                <View style={styles.detailMeta}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.metaLabel}>RECIPIENTS</Text>
                    <Text selectable style={styles.metaValue}>{notification.recipient}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.metaLabel}>DELIVERY</Text>
                    <Text style={[styles.metaValue, { color: failed ? colors.danger : colors.ok }]}>{statusLabel}</Text>
                  </View>
                </View>
                {notification.error ? (
                  <View style={styles.deliveryError}>
                    <Text style={styles.deliveryErrorTitle}>Delivery issue</Text>
                    <Text style={styles.deliveryErrorText}>{notification.error}</Text>
                  </View>
                ) : null}
                {notification.htmlContent
                  ? <EmailHtmlPreview html={notification.htmlContent} subject={notification.subject} message={notification.message} />
                  : <EmailPreview notification={notification} />}
              </View>
            ) : null}
            <Pressable onPress={() => toggleNotification(notification)} style={styles.detailButton}>
              <Text style={styles.detailButtonText}>{expanded ? 'Close message' : 'Open full email'}</Text>
              <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.forest} />
            </Pressable>
          </Card>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 36 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  headingIcon: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.goldTint, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.ink, fontSize: 24, fontWeight: '900' },
  subtitle: { color: colors.muted, fontSize: 12, marginTop: 4 },
  summaryRow: { flexDirection: 'row', gap: 9, marginBottom: 16 },
  summaryCard: { flex: 1, minHeight: 74, padding: 12, borderRadius: radius.md, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line },
  summaryValue: { color: colors.forest, fontSize: 23, fontWeight: '900' },
  summaryLabel: { color: colors.muted, fontSize: 11, marginTop: 2 },
  refreshCard: { width: 78, minHeight: 74, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center', gap: 5 },
  refreshLabel: { color: colors.forest, fontSize: 10, fontWeight: '800' },

  chipRow: { gap: 8, paddingVertical: 12, paddingRight: 4 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 36, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line },
  chipActive: { backgroundColor: colors.forest, borderColor: colors.forest },
  chipText: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: '#fff' },
  chipCount: { minWidth: 20, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center' },
  chipCountText: { color: colors.forest, fontSize: 10, fontWeight: '800' },
  moreButton: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 36, borderRadius: 999, backgroundColor: colors.forestTint, borderWidth: 1, borderColor: colors.line },
  moreButtonOn: { borderColor: colors.forestMid },
  moreText: { color: colors.forest, fontSize: 12, fontWeight: '800' },
  morePanel: { padding: 14, marginBottom: 6, borderRadius: radius.md, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line },
  panelLabel: { color: colors.faint, fontSize: 10, fontWeight: '900', letterSpacing: 1, marginBottom: 8 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },

  listHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10, marginBottom: 11 },
  sectionTitle: { color: colors.ink, fontSize: 17, fontWeight: '900' },
  sectionSubtitle: { color: colors.muted, fontSize: 11, marginTop: 3 },
  clearButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 },
  clearText: { color: colors.muted, fontSize: 12, fontWeight: '700' },

  notificationCard: { marginBottom: 10, padding: 13, borderWidth: 1, borderColor: colors.line },
  unreadCard: { borderColor: colors.gold, borderLeftWidth: 3 },
  notificationTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  typeIcon: { width: 39, height: 39, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  messageSummary: { flex: 1 },
  subjectRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  subject: { flex: 1, color: colors.ink, fontSize: 14, fontWeight: '800' },
  preview: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 5 },
  metadata: { color: colors.faint, fontSize: 10, marginTop: 7 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.gold, marginTop: 5 },
  detail: { marginTop: 13, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line },
  detailMeta: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginBottom: 12 },
  metaLabel: { color: colors.faint, fontSize: 9, fontWeight: '900', letterSpacing: 0.8 },
  metaValue: { color: colors.ink, fontSize: 11, fontWeight: '700', marginTop: 3 },
  emailPaper: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.cream },
  emailBrand: { paddingHorizontal: 16, paddingVertical: 13, backgroundColor: colors.forest },
  emailBrandTitle: { color: '#fff', fontSize: 15, fontWeight: '900' },
  emailBrandCaption: { color: colors.goldTint, fontSize: 9, fontWeight: '800', letterSpacing: 1.1, marginTop: 3 },
  emailContent: { paddingHorizontal: 14, paddingVertical: 16, backgroundColor: '#fff' },
  emailSubject: { color: colors.forest, fontSize: 17, fontWeight: '900', lineHeight: 23, marginBottom: 10 },
  emailParagraph: { color: colors.ink, fontSize: 13, lineHeight: 20, marginVertical: 3 },
  emailBullet: { color: colors.ink, fontSize: 13, lineHeight: 20, paddingLeft: 8 },
  emailFact: { paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.line },
  emailFactLabel: { color: colors.muted, fontSize: 12 },
  emailFactValue: { color: colors.forest, fontSize: 13, fontWeight: '800', marginTop: 3 },
  deliveryError: { backgroundColor: colors.dangerTint, borderRadius: radius.sm, padding: 10, marginTop: 10 },
  deliveryErrorTitle: { color: colors.danger, fontSize: 11, fontWeight: '900' },
  deliveryErrorText: { color: colors.danger, fontSize: 11, lineHeight: 16, marginTop: 3 },
  emailFooter: { color: colors.muted, textAlign: 'center', fontSize: 10, paddingHorizontal: 12, paddingVertical: 11 },
  detailButton: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', paddingTop: 11 },
  detailButtonText: { color: colors.forest, fontSize: 11, fontWeight: '800' },
  errorCard: { marginBottom: 12, backgroundColor: colors.dangerTint },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  errorText: { flex: 1, color: colors.danger, fontSize: 12, lineHeight: 18 },
  emptyCard: { paddingVertical: 22, alignItems: 'center', justifyContent: 'center' },
  loadingText: { color: colors.muted, fontSize: 12, marginTop: 8 },
});