import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { HistoryRow } from '@/components/HistoryRow';
import { FadeIn, Skeleton } from '@/components/motion';
import { Body, Card, Empty } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import type { HistoryItem } from '@/lib/api';
import { printAgain } from '@/lib/history';
import { usePrinter } from '@/lib/printers';

export default function HistoryScreen() {
  const t = useTheme();
  const { printer: id } = useLocalSearchParams<{ printer: string }>();
  const { client: api, info } = usePrinter(id);
  const fromBridge = info?.capabilities.history === 'bridge';
  const canReprint = info?.capabilities.startPrint !== false;
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      setItems(await api.history());
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [api]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      <Stack.Screen options={{ title: info ? `${info.name} prints` : 'Recent prints' }} />
      <FlatList
        contentContainerStyle={styles.content}
        data={items || []}
        keyExtractor={(h) => h.id}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.muted} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        ListHeaderComponent={
          <View style={{ gap: 8, marginBottom: 4 }}>
            <Body style={{ color: t.muted, fontSize: 13 }}>
              {fromBridge
                ? 'Bambu printers keep no print history, so your bridge records every job it sees from the moment the printer was added.'
                : "From your printer's memory. Tap a print to start it again if its file is still on the printer."}
            </Body>
            {error ? <Body style={{ color: t.bad }}>{error}</Body> : null}
          </View>
        }
        ListEmptyComponent={
          items ? (
            <Empty title="No prints yet" body="Finished prints will show up here." />
          ) : error ? undefined : (
            <View style={{ gap: 10 }}>
              {[0, 1, 2, 3].map((i) => (
                <Card key={i} style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Skeleton w={64} h={64} r={14} />
                  <View style={{ flex: 1, gap: 8 }}><Skeleton w="70%" h={14} /><Skeleton w="45%" h={11} /></View>
                </Card>
              ))}
            </View>
          )
        }
        renderItem={({ item }) => (
          <FadeIn>
            <Card>
              <HistoryRow item={item} onPress={api && canReprint ? () => printAgain(api, item) : undefined} />
            </Card>
          </FadeIn>
        )}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center', flexGrow: 1 },
});
