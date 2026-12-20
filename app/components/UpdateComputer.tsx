import { Text, View } from 'react-native';

import { Icon } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { NEEDED_BRIDGE, useBridgeVersion } from '@/lib/bridgeVersion';

// Shown when the computer still runs an older Centauri Anywhere. The 3D
// view and slicer tools come from the computer, so they stay old until the
// new setup runs there.
export function UpdateComputer({ compact = false }: { compact?: boolean }) {
  const t = useTheme();
  const { version, outdated } = useBridgeVersion();
  if (!outdated) return null;
  return (
    <View style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: 14, backgroundColor: t.warn + '22', borderWidth: 1, borderColor: t.warn + '66' }}>
      <Icon name="computer" size={18} color={t.warn} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: t.text, fontWeight: '700', fontSize: 14 }}>Update Centauri Anywhere on your computer</Text>
        <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>
          {compact
            ? `Your computer has version ${version}. Zoom, moving the model and the slicer tools need ${NEEDED_BRIDGE}.`
            : `Your computer has version ${version}. Smooth zoom, moving the model and the slicer tools need ${NEEDED_BRIDGE}. On the computer, unzip the new Windows setup and double-click "Install Centauri Anywhere". Your printers and projects stay.`}
        </Text>
      </View>
    </View>
  );
}
