import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { PressScale } from '@/components/motion';
import { Body, Button, Card, Icon } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { BRAND_LABEL } from '@/lib/api';
import { usePrinters } from '@/lib/printers';
import { useSettings } from '@/lib/settings';

// Every printer Spoolink knows about. Tap one to change it.
export default function PrintersScreen() {
  const t = useTheme();
  const settings = useSettings();
  const { printers } = usePrinters();
  return (
    <ScrollView style={{ backgroundColor: t.background }} contentContainerStyle={styles.content}>
      <Card>
        {printers?.map((p) => (
          <PressScale key={p.id} onPress={() => router.push({ pathname: '/printers/add', params: { id: p.id } })}>
            <View style={[styles.found, { backgroundColor: t.track }]}>
              <View style={[styles.brandDot, { backgroundColor: p.brand === 'bambu' ? '#00ae42' : t.tint }]}>
                <Icon name="printer" size={15} color="#fff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{p.name}</Text>
                <Text style={{ color: t.muted, fontSize: 12 }}>{BRAND_LABEL[p.brand]} {p.model} · {p.ip}</Text>
              </View>
              <Icon name="chevron" size={14} color={t.muted} />
            </View>
          </PressScale>
        ))}
        {printers && !printers.length ? (
          <Body style={{ color: t.muted, fontSize: 13 }}>
            {settings.mode === 'local' ? 'Search your Wi-Fi to find your printer.' : 'Your computer has no printers yet.'}
          </Body>
        ) : null}
        <Button title="Add printer" icon="plus" kind={printers?.length ? 'secondary' : 'primary'} onPress={() => router.push('/printers/add')} />
        {settings.mode === 'local' ? (
          <Body style={{ color: t.muted, fontSize: 12, lineHeight: 17 }}>Home Wi-Fi mode talks to Elegoo and Bambu Lab printers directly. Away from home, use Anywhere mode with your computer.</Body>
        ) : null}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, maxWidth: 720, width: '100%', alignSelf: 'center' },
  brandDot: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  found: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, padding: 14 },
});
