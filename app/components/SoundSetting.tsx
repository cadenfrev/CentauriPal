import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { Toggle } from '@/components/motion';
import { Card } from '@/components/ui';
import { IconBadge, SETTING_COLORS } from '@/components/SettingsRow';
import { useTheme } from '@/constants/Colors';
import { launchSoundOn, playLaunchSound, setLaunchSound } from '@/lib/launchSound';

// Settings switch for the opening sound.
export function SoundSetting() {
  const t = useTheme();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { launchSoundOn().then(setOn); }, []);
  if (on == null) return null;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <IconBadge icon="sound" color={SETTING_COLORS.sound} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Opening sound</Text>
          <Text style={{ color: t.muted, fontSize: 13, lineHeight: 18 }}>
            {Platform.OS === 'ios' ? 'Plays when Spoolink opens, unless your iPhone is on silent.' : Platform.OS === 'web' ? 'Plays when Spoolink opens, if the browser allows sound.' : 'Plays when Spoolink opens, at media volume.'}
          </Text>
        </View>
        <Toggle value={on} onChange={async (v) => { setOn(v); await setLaunchSound(v); if (v) playLaunchSound(); }} />
      </View>
    </Card>
  );
}
