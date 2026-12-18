import { useEffect, useRef } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';

export function WebFrame({ uri, style, interactive = true, message }: {
  uri: string; style?: StyleProp<ViewStyle>; interactive?: boolean; message?: object;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const json = message ? JSON.stringify(message) : null;

  useEffect(() => {
    if (json) ref.current?.contentWindow?.postMessage(JSON.parse(json), '*');
  }, [json]);

  return (
    <View style={style}>
      <iframe
        ref={ref}
        src={uri}
        title="bridge view"
        style={{ border: 0, width: '100%', height: '100%', pointerEvents: interactive ? 'auto' : 'none', background: 'transparent' }}
      />
    </View>
  );
}
