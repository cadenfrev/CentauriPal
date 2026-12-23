import { useEffect, useRef } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';

import type { WebSource } from '@/lib/api';

export function WebFrame({ source, style, interactive = true, message, onMessage }: {
  source: WebSource | null; style?: StyleProp<ViewStyle>; interactive?: boolean; message?: object;
  onMessage?: (data: any) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const json = message ? JSON.stringify(message) : null;

  useEffect(() => {
    if (json) ref.current?.contentWindow?.postMessage(JSON.parse(json), '*');
  }, [json]);

  const handler = useRef(onMessage);
  handler.current = onMessage;
  useEffect(() => {
    const listen = (e: MessageEvent) => {
      // Only messages from this frame's own page.
      if (e.source && e.source === ref.current?.contentWindow) handler.current?.(e.data);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);

  return (
    <View style={style}>
      {source ? (
        <iframe
          ref={ref}
          src={source.uri}
          srcDoc={source.html}
          title="view"
          style={{ border: 0, width: '100%', height: '100%', pointerEvents: interactive ? 'auto' : 'none', background: 'transparent' }}
        />
      ) : null}
    </View>
  );
}
