import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme';

export default function NativeBarcodeScanner() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Camera scanning is available in the Android app.</Text>
      <Text style={styles.message}>Use the product search or enter a barcode in the Stock editor on web.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.forestDark },
  title: { color: '#fff', fontSize: 16, fontWeight: '800', textAlign: 'center' },
  message: { color: '#E1E9E2', fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 9 },
});
