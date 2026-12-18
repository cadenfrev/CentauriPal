import { Link, Stack } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/constants/Colors';

export default function NotFoundScreen() {
  const t = useTheme();
  return (
    <>
      <Stack.Screen options={{ title: 'Not found' }} />
      <View style={[styles.container, { backgroundColor: t.background }]}>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }}>This screen doesn't exist.</Text>
        <Link href="/" style={styles.link}>
          <Text style={{ color: t.tint, fontSize: 15 }}>Go to the printer</Text>
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  link: { marginTop: 15, paddingVertical: 15 },
});
