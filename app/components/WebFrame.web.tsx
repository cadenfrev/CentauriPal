import { useEffect, useRef } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';

import type { WebSource } from '@/lib/api';

export function WebFrame({ source, style, interactive = true, message }: {
  source: WebSource | null; style?: StyleProp<ViewStyle>; interactive?: boolean; message?: object;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const json = message ? JSON.stringify(message) : null;

  useEffect(() => {
    if (json) ref.current?.contentWindow?.postMessage(JSON.parse(json), '*');
  }, [json]);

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
