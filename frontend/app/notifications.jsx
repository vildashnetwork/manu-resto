import React, { useContext, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Card, Btn, Pill, Empty, useLoad, ScreenShimmer, screenStyle, body } from '../src/components/ui';
import { NotificationContext } from '../src/components/AppNavigation';
import { getNotifications, markAllNotificationsRead, markNotificationRead } from '../src/api/repo';
import { fmtDateTime } from '../src/utils';
import { colors } from '../src/theme';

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

export default function Notifications() {
  const [data, reload, loading] = useLoad(async () => getNotifications());
  const [opened, setOpened] = useState({});
  const [busy, setBusy] = useState(false);
  const { refreshUnreadCount } = useContext(NotificationContext);
  const notifications = data?.notifications || [];
  const unreadCount = data?.unreadCount || 0;

  async function openNotification(notification) {
    const willOpen = !opened[notification.id];
    setOpened((current) => ({ ...current, [notification.id]: willOpen }));
    if (!willOpen || notification.readAt) return;
    try {
      await markNotificationRead(notification.id);
      await Promise.all([reload(), refreshUnreadCount()]);
    } catch (error) {
      Alert.alert('Cannot mark notification as read', error.message || String(error));
      setOpened((current) => ({ ...current, [notification.id]: false }));
    }
  }

  async function markAllRead() {
    if (busy || unreadCount === 0) return;
    setBusy(true);
    try {
      await markAllNotificationsRead();
      await Promise.all([reload(), refreshUnreadCount()]);
    } catch (error) {
      Alert.alert('Cannot mark notifications as read', error.message || String(error));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <ScreenShimmer variant="list" />;

  return (
    <ScrollView style={screenStyle} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 36 }}>
      <View style={[body, { paddingTop: 16 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.ink, fontSize: 24, fontWeight: '900' }}>Email notifications</Text>
            <Text style={{ color: colors.muted, marginTop: 4 }}>
              {unreadCount ? `${unreadCount} unread` : 'All caught up'} · delivery history
            </Text>
          </View>
          <Btn small variant="soft" icon="checkmark-done-outline" title={busy ? 'Marking…' : 'Mark all read'} onPress={markAllRead} disabled={busy || unreadCount === 0} />
        </View>

        {notifications.length === 0 ? (
          <Card><Empty icon="notifications-outline" title="No email notifications yet" hint="Notifications sent to your configured email will appear here." /></Card>
        ) : notifications.map((notification) => {
          const expanded = Boolean(opened[notification.id]);
          const failed = notification.status === 'failed';
          return (
            <Card key={notification.id} style={{ marginBottom: 10, borderWidth: notification.readAt ? 0 : 1, borderColor: notification.readAt ? colors.line : colors.gold }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                <View style={{ width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: failed ? colors.dangerTint : colors.forestTint }}>
                  <Ionicons name={iconForType[notification.type] || 'mail-outline'} size={20} color={failed ? colors.danger : colors.forest} />
                </View>
                <View style={{ flex: 1, marginLeft: 11 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    <Text style={{ flex: 1, color: colors.ink, fontWeight: notification.readAt ? '700' : '900', fontSize: 15 }} numberOfLines={2}>{notification.subject}</Text>
                    <Pill label={failed ? 'Failed' : notification.status === 'sending' ? 'Sending' : 'Sent'} tone={failed ? 'danger' : notification.status === 'sent' ? 'ok' : 'warn'} />
                  </View>
                  <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>
                    {fmtDateTime(notification.created_at)} · {notification.recipient}
                  </Text>
                </View>
              </View>
              {expanded ? (
                <View style={{ marginTop: 13, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line }}>
                  <Text selectable style={{ color: colors.ink, fontSize: 14, lineHeight: 21 }}>{notification.message}</Text>
                  {notification.error ? <Text style={{ color: colors.danger, fontSize: 12, lineHeight: 18, marginTop: 10 }}>Delivery issue: {notification.error}</Text> : null}
                </View>
              ) : null}
              <Btn
                small
                variant="soft"
                icon={expanded ? 'chevron-up-outline' : 'open-outline'}
                title={expanded ? 'Hide details' : 'View details'}
                onPress={() => openNotification(notification)}
                style={{ alignSelf: 'flex-start', marginTop: 10 }}
              />
            </Card>
          );
        })}
      </View>
    </ScrollView>
  );
}
