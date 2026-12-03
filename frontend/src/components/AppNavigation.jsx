import React from 'react';
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getUnreadNotificationCount } from '../api/repo';
import { colors, radius } from '../theme';

export const DrawerContext = React.createContext(() => {});
export const NotificationContext = React.createContext({ unreadCount: 0, refreshUnreadCount: async () => {} });
export const RefreshContext = React.createContext({
  registerRefresh: () => {},
  unregisterRefresh: () => {},
  refresh: async () => {},
  refreshing: false,
  canRefresh: false,
});

export function NotificationProvider({ children }) {
  const [unreadCount, setUnreadCount] = React.useState(0);
  const refreshUnreadCount = React.useCallback(async () => {
    try {
      setUnreadCount(await getUnreadNotificationCount());
    } catch (error) {
      console.warn('Could not refresh notification count:', error.message || error);
    }
  }, []);

  React.useEffect(() => {
    refreshUnreadCount();
    const timer = setInterval(refreshUnreadCount, 30_000);
    return () => clearInterval(timer);
  }, [refreshUnreadCount]);

  return (
    <NotificationContext.Provider value={{ unreadCount, refreshUnreadCount }}>
      {children}
    </NotificationContext.Provider>
  );
}

export function RefreshProvider({ children }) {
  const [handler, setHandler] = React.useState(null);
  const [refreshing, setRefreshing] = React.useState(false);

  const registerRefresh = React.useCallback((nextHandler) => {
    setHandler(() => nextHandler);
  }, []);
  const unregisterRefresh = React.useCallback((currentHandler) => {
    setHandler((activeHandler) => (activeHandler === currentHandler ? null : activeHandler));
  }, []);
  const refresh = React.useCallback(async () => {
    if (!handler || refreshing) return;
    setRefreshing(true);
    try {
      await handler();
    } finally {
      setRefreshing(false);
    }
  }, [handler, refreshing]);

  return (
    <RefreshContext.Provider value={{ registerRefresh, unregisterRefresh, refresh, refreshing, canRefresh: Boolean(handler) }}>
      {children}
    </RefreshContext.Provider>
  );
}

const LINKS = [
  { label: 'Home', path: '/', icon: 'home-outline' },
  { label: 'Sales', path: '/sales', icon: 'cart-outline' },
  { label: 'Customers', path: '/customers', icon: 'people-outline' },
  { label: 'Settlements & exchanges', path: '/settlements', icon: 'swap-horizontal-outline' },
  { label: 'ManuAI', path: '/manuai', icon: 'sparkles-outline' },
  { label: 'Notifications', path: '/notifications', icon: 'notifications-outline' },
  { label: 'Stock', path: '/stock', icon: 'cube-outline' },
  { label: 'Reports', path: '/reports', icon: 'bar-chart-outline' },
  { label: 'Settings', path: '/settings', icon: 'settings-outline' },
];

export function HeaderBrandTitle() {
  return (
    <View style={s.headerBrand}>
      <Image source={require('../../public/receipt-logo.png')} style={s.headerLogo} resizeMode="contain" />
      <Text style={s.headerName} numberOfLines={1}>Manu’s Resto</Text>
    </View>
  );
}

export function MenuButton({ onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Open navigation menu"
      hitSlop={10}
      style={s.menuButton}
    >
      <Ionicons name="menu" size={25} color="#fff" />
    </Pressable>
  );
}

export function RefreshButton() {
  const { refresh, refreshing, canRefresh } = React.useContext(RefreshContext);

  return (
    <Pressable
      onPress={refresh}
      disabled={!canRefresh || refreshing}
      accessibilityRole="button"
      accessibilityLabel="Refresh data"
      accessibilityState={{ disabled: !canRefresh || refreshing, busy: refreshing }}
      hitSlop={10}
      style={s.refreshButton}
    >
      {refreshing
        ? <ActivityIndicator size="small" color="#fff" />
        : <Ionicons name="refresh" size={22} color={canRefresh ? '#fff' : 'rgba(255,255,255,0.5)'} />}
    </Pressable>
  );
}

export function NotificationButton() {
  const router = useRouter();
  const { unreadCount } = React.useContext(NotificationContext);
  return (
    <Pressable
      onPress={() => router.push('/notifications')}
      accessibilityRole="button"
      accessibilityLabel={unreadCount > 0 ? `${unreadCount} unread notifications` : 'Notifications'}
      hitSlop={8}
      style={s.notificationButton}
    >
      <Ionicons name="notifications-outline" size={22} color="#fff" />
      {unreadCount > 0 ? (
        <View style={s.notificationBadge}>
          <Text style={s.notificationBadgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export function HeaderActions() {
  return (
    <View style={s.headerActions}>
      <NotificationButton />
      <RefreshButton />
    </View>
  );
}

export function AppDrawer({ visible, onClose }) {
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const router = useRouter();

  function navigate(path) {
    onClose();
    router.replace(path);
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.overlay}>
        <View style={[s.drawer, { paddingTop: insets.top + 12, paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={s.brandCard}>
            <Image source={require('../../public/receipt-logo.png')} style={s.drawerLogo} resizeMode="contain" />
            <View style={{ flex: 1 }}>
              <Text style={s.brandName}>Manu’s Resto</Text>
              <Text style={s.brandSubtitle}>MANAGER</Text>
            </View>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close navigation menu" hitSlop={10}>
              <Ionicons name="close" size={24} color="#fff" />
            </Pressable>
          </View>

          <Text style={s.menuCaption}>WORKSPACE</Text>
          <View style={s.links}>
            {LINKS.map((link) => {
              const active = link.path === '/'
                ? pathname === '/' || pathname === '/index'
                : pathname === link.path || pathname.startsWith(`${link.path}/`);
              return (
                <Pressable
                  key={link.path}
                  onPress={() => navigate(link.path)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [s.link, active && s.linkActive, pressed && !active && s.linkPressed]}
                >
                  <Ionicons name={link.icon} size={21} color={active ? colors.forestDark : '#E1E9E2'} />
                  <Text style={[s.linkText, active && s.linkTextActive]}>{link.label}</Text>
                  {active ? <View style={s.activeMark} /> : null}
                </Pressable>
              );
            })}
          </View>

          <View style={s.footer}>
            <Text style={s.footerTitle}>Good food · Great drinks</Text>
            <Text style={s.footerSubtitle}>Manu’s Resto Manager</Text>
          </View>
        </View>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close navigation menu" />
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.42)' },
  drawer: { width: 300, maxWidth: '84%', backgroundColor: colors.forestDark, paddingHorizontal: 18 },
  backdrop: { flex: 1 },
  brandCard: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingBottom: 22, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.16)' },
  drawerLogo: { width: 54, height: 54, borderRadius: 14, backgroundColor: '#fff' },
  brandName: { color: '#fff', fontSize: 17, fontWeight: '800' },
  brandSubtitle: { color: colors.gold, fontSize: 10, fontWeight: '800', letterSpacing: 1.6, marginTop: 3 },
  menuCaption: { color: '#AAB8AD', fontSize: 10, fontWeight: '800', letterSpacing: 1.5, marginTop: 26, marginBottom: 10 },
  links: { gap: 5 },
  link: { minHeight: 49, flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: radius.md, paddingHorizontal: 13 },
  linkActive: { backgroundColor: colors.gold },
  linkPressed: { backgroundColor: 'rgba(255,255,255,0.1)' },
  linkText: { color: '#E1E9E2', fontSize: 15, fontWeight: '600', flex: 1 },
  linkTextActive: { color: colors.forestDark, fontWeight: '800' },
  activeMark: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.forestDark },
  footer: { marginTop: 'auto', paddingTop: 18, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)' },
  footerTitle: { color: '#fff', fontSize: 12, fontWeight: '700' },
  footerSubtitle: { color: '#AAB8AD', fontSize: 11, marginTop: 5 },
  headerBrand: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 220 },
  headerLogo: { width: 34, height: 34 },
  headerName: { color: '#fff', fontSize: 16, fontWeight: '800' },
  menuButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  refreshButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  headerActions: { flexDirection: 'row', alignItems: 'center', marginRight: 4 },
  notificationButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  notificationBadge: { position: 'absolute', top: 3, right: 3, minWidth: 17, height: 17, paddingHorizontal: 3, borderRadius: 9, backgroundColor: '#D84736', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.forest },
  notificationBadgeText: { color: '#fff', fontSize: 9, fontWeight: '900' },
});
