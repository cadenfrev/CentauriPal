import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { FadeIn, Pill, PillTabs, PressScale, Skeleton } from '@/components/motion';
import { Body, Button, Card, Empty, Field, Icon, ScreenHeader } from '@/components/ui';
import { useTheme } from '@/constants/Colors';
import { QueueCard } from '@/components/QueueCard';
import { Project, ProjectStatus } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { relativeDate } from '@/lib/format';
import { useSettings } from '@/lib/settings';

const FILTERS: { value: ProjectStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'later', label: 'Later' },
  { value: 'done', label: 'Done' },
];

export default function ProjectsScreen() {
  const t = useTheme();
  const { api } = useSettings();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ProjectStatus>('active');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      setProjects(await api.projects());
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [api]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!api) {
    return (
      <View style={{ flex: 1, backgroundColor: t.background, paddingHorizontal: 16 }}>
        <ScreenHeader eyebrow="Keep models, notes and prints together" title="Projects" />
        <Empty title="Not connected" body="Connect to your bridge in Settings to see your projects." />
      </View>
    );
  }

  const create = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const p = await api.createProject({ name: name.trim(), status: filter });
      setName('');
      setAdding(false);
      router.push({ pathname: '/project/[id]', params: { id: p.id } });
    } catch (e: any) {
      notify('Could not create project', e.message);
    } finally {
      setSaving(false);
    }
  };

  const shown = (projects || []).filter((p) => p.status === filter);
  const counts = (s: ProjectStatus) => (projects || []).filter((p) => p.status === s).length;

  return (
    <FlatList
      style={{ backgroundColor: t.background }}
      contentContainerStyle={styles.content}
      data={shown}
      keyExtractor={(p) => p.id}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.muted} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      ListHeaderComponent={
        <View style={{ gap: 14, marginBottom: 12 }}>
          <ScreenHeader
            eyebrow="Keep models, notes and prints together"
            title="Projects"
            right={!adding ? <Pill title="New" icon="plus" onPress={() => setAdding(true)} /> : null}
          />
          <QueueCard />
          <PillTabs
            value={filter}
            onChange={setFilter}
            options={FILTERS.map((f) => ({ value: f.value, label: projects && counts(f.value) ? `${f.label} · ${counts(f.value)}` : f.label }))}
          />
          {adding ? (
            <FadeIn>
              <Card>
                <Field label="Project name" value={name} onChangeText={setName} placeholder="e.g. Desk cable organizer" autoFocus autoCapitalize="sentences" onSubmitEditing={create} returnKeyType="done" />
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Button title="Cancel" kind="secondary" onPress={() => { setAdding(false); setName(''); }} style={{ flex: 1 }} />
                  <Button title="Create" onPress={create} busy={saving} disabled={!name.trim()} style={{ flex: 1 }} />
                </View>
              </Card>
            </FadeIn>
          ) : null}
          {error ? <Body style={{ color: t.bad }}>{error}</Body> : null}
        </View>
      }
      ListEmptyComponent={
        projects ? (
          <Empty
            title={filter === 'later' ? 'Nothing saved for later' : filter === 'done' ? 'No finished projects yet' : 'No active projects'}
            body={filter === 'later' ? 'Move a project here when you want to come back to it.' : 'Create a project to keep its models, notes and prints together.'}
          />
        ) : (
          <View style={{ gap: 10 }}>
            {[0, 1, 2].map((i) => (
              <Card key={i} style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Skeleton w={44} h={44} r={14} />
                <View style={{ flex: 1, gap: 8 }}>
                  <Skeleton w="60%" h={14} />
                  <Skeleton w="40%" h={11} />
                </View>
              </Card>
            ))}
          </View>
        )
      }
      renderItem={({ item }) => (
        <FadeIn>
          <PressScale onPress={() => router.push({ pathname: '/project/[id]', params: { id: item.id } })}>
            <Card style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={[styles.badge, { backgroundColor: t.track }]}>
                <Icon name="cube" size={20} color={t.tint} />
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ color: t.text, fontSize: 16, fontWeight: '600', letterSpacing: -0.2 }} numberOfLines={1}>{item.name}</Text>
                <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>
                  {item.models.length} {item.models.length === 1 ? 'model' : 'models'}{item.links?.length ? ` · ${item.links.length} ${item.links.length === 1 ? 'link' : 'links'}` : ''} · updated {relativeDate(item.updatedAt)}
                </Text>
              </View>
              <Icon name="chevron" size={14} color={t.muted} />
            </Card>
          </PressScale>
        </FadeIn>
      )}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
    />
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 32, maxWidth: 720, width: '100%', alignSelf: 'center', flexGrow: 1 },
  badge: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
