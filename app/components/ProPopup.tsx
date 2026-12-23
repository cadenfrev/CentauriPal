import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { Pill } from '@/components/motion';
import { IconBadge, SETTING_COLORS } from '@/components/SettingsRow';
import { useTheme } from '@/constants/Colors';
import type { License } from '@/lib/api';

// The Spoolink Pro offer for people without Pro. "Not now" closes it; it
// comes back the next time they tap Slice.
export function ProPopup({ visible, license, onClose }: { visible: boolean; license: License | null; onClose: () => void }) {
  const t = useTheme();
  const freeTry = license && !license.freeTry.used;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]} onPress={() => {}}>
          <IconBadge icon="pro" color={SETTING_COLORS.pro} size={48} />
          <Text style={{ color: t.text, fontSize: 20, fontWeight: '700', textAlign: 'center' }}>Slicing is part of Spoolink Pro</Text>
          <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20, textAlign: 'center' }}>
            Look around, move, cut and paint supports for free. Turning a model into a print takes Pro, a one-time purchase.
            {freeTry ? ' You can also slice the built-in 3DBenchy once for free.' : ''}
          </Text>
          <View style={{ gap: 8, alignSelf: 'stretch', marginTop: 6 }}>
            <Pill title="See Spoolink Pro" onPress={() => { onClose(); router.push('/pro'); }} />
            <Pill title="Not now" kind="soft" onPress={onClose} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 380, borderRadius: 24, borderWidth: 1, padding: 22, gap: 10, alignItems: 'center' },
});
