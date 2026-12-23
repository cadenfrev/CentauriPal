import { useEffect, useRef } from 'react';
import { ActivityIndicator, StyleProp, View, ViewStyle } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import type { WebSource } from '@/lib/api';

// Shows a bridge page (camera or 3D viewer), or inline HTML in local mode.
// `message` is delivered to the page as a window "message" event whenever it changes.
export function WebFrame({ source, style, interactive = true, message, onMessage }: {
  source: WebSource | null; style?: StyleProp<ViewStyle>; interactive?: boolean; message?: object;
  onMessage?: (data: any) => void;
}) {
  const ref = useRef<any>(null);
  const json = message ? JSON.stringify(message) : null;

  useEffect(() => {
    if (!json) return;
    ref.current?.injectJavaScript(`window.dispatchEvent(new MessageEvent('message', { data: ${json} })); true;`);
  }, [json]);

  if (!source) {
    return <View style={[style, { alignItems: 'center', justifyContent: 'center' }]}><ActivityIndicator color="#8a8f98" /></View>;
  }

  return (
    <WebView
      ref={ref}
      source={source.html != null ? { html: source.html, baseUrl: source.baseUrl } : { uri: source.uri! }}
      injectedJavaScript={source.afterLoad}
      style={[{ backgroundColor: 'transparent' }, style]}
      originWhitelist={['*']}
      javaScriptEnabled
      mixedContentMode="always"
      scrollEnabled={false}
      // Android: the page keeps the finger while you drag inside it, so
      // turning a 3D model doesn't scroll the screen behind it.
      nestedScrollEnabled
      bounces={false}
      overScrollMode="never"
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      pointerEvents={interactive ? 'auto' : 'none'}
      setSupportMultipleWindows={false}
      onMessage={(e: WebViewMessageEvent): void => { try { onMessage?.(JSON.parse(e.nativeEvent.data)); } catch { /* not ours */ } }}
    />
  );
}
