import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '../theme';

export default function EmailHtmlPreview({ subject, message }) {
  return (
    <View style={styles.fallback}>
      <View style={styles.brand}><Text style={styles.brandName}>Manu's Resto</Text><Text style={styles.brandLabel}>MANAGER NOTIFICATION</Text></View>
      <View style={styles.body}>
        <Text style={styles.subject}>{subject}</Text>
        <Text selectable style={styles.content}>{message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { overflow: 'hidden', borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: '#F7F2E8' },
  brand: { padding: 14, backgroundColor: colors.forest },
  brandName: { color: '#fff', fontSize: 14, fontWeight: '900' },
  brandLabel: { color: colors.goldTint, fontSize: 9, fontWeight: '800', letterSpacing: 1, marginTop: 3 },
  body: { padding: 14, backgroundColor: '#fff' },
  subject: { color: colors.forest, fontSize: 16, fontWeight: '900', marginBottom: 8 },
  content: { color: colors.ink, fontSize: 12, lineHeight: 19 },
});
