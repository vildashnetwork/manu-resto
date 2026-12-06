import React from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

export default function EmailHtmlPreview({ html }) {
  return (
    <View style={styles.frame}>
      <WebView
        originWhitelist={['*']}
        source={{ html }}
        javaScriptEnabled={false}
        domStorageEnabled={false}
        scrollEnabled
        style={styles.webView}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { height: 520, overflow: 'hidden', borderRadius: 12, borderWidth: 1, borderColor: '#E4DECF', backgroundColor: '#F7F2E8' },
  webView: { flex: 1, backgroundColor: '#F7F2E8' },
});
