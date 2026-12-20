import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui';
import { useTheme } from '@/constants/Colors';

export const qrScannerSupported = true;

// Camera view that reports the first QR code it sees.
export function QrScanner({ onScan, onCancel }: { onScan: (text: string) => void; onCancel: () => void }) {
  const t = useTheme();
  const [perm, request] = useCameraPermissions();
  const done = useRef(false);

  if (!perm) return <View style={styles.box} />;
  if (!perm.granted) {
    return (
      <View style={[styles.box, styles.center, { backgroundColor: t.track }]}>
        <Text style={{ color: t.text, textAlign: 'center', fontSize: 15, lineHeight: 21 }}>
          The camera is only used to read the QR code on your computer.
        </Text>
        <Button title={perm.canAskAgain ? 'Allow camera' : 'Camera is turned off in settings'} icon="qr" onPress={request} disabled={!perm.canAskAgain} />
        <Button title="Cancel" kind="secondary" onPress={onCancel} />
      </View>
    );
  }
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.box}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            if (done.current) return;
            done.current = true;
            onScan(data);
            setTimeout(() => { done.current = false; }, 2500);
          }}
        />
        <View pointerEvents="none" style={styles.frame} />
      </View>
      <Button title="Cancel" kind="secondary" onPress={onCancel} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: '100%', aspectRatio: 1, borderRadius: 24, overflow: 'hidden', backgroundColor: '#000' },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  frame: { position: 'absolute', left: '18%', top: '18%', right: '18%', bottom: '18%', borderWidth: 3, borderColor: '#ffffffcc', borderRadius: 22 },
});
