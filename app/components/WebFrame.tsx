import { useEffect, useRef } from 'react';
import { StyleProp, ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';

// Shows one of the bridge's pages (camera or 3D viewer) inside the app.
// `message` is delivered to the page as a window "message" event whenever it changes.
export function WebFrame({ uri, style, interactive = true, message }: {
  uri: string; style?: StyleProp<ViewStyle>; interactive?: boolean; message?: object;
}) {
  const ref = useRef<any>(null);
  const json = message ? JSON.stringify(message) : null;

  useEffect(() => {
    if (!json) return;
    ref.current?.injectJavaScript(`window.dispatchEvent(new MessageEvent('message', { data: ${json} })); true;`);
  }, [json]);

  return (
    <WebView
      ref={ref}
      source={{ uri }}
      style={[{ backgroundColor: 'transparent' }, style]}
      originWhitelist={['*']}
      javaScriptEnabled
      scrollEnabled={false}
      bounces={false}
      overScrollMode="never"
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      pointerEvents={interactive ? 'auto' : 'none'}
      setSupportMultipleWindows={false}
    />
  );
}
