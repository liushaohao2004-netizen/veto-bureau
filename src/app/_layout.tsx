import { CloudContext, CloudNotice, useCloudSession } from '@/cloud/context';
import { storage } from '@/cloud/preview';
import { monthBounds } from '@/domain/conversion';
import type { ReplyData } from '@/domain/protocol';
import { useEffect, useState, useCallback, useRef } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type ErrorBoundaryProps } from 'expo-router';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { setAudioModeAsync } from 'expo-audio';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { CapsuleButton } from '@/components/paper';
import { migrate } from '@/db/migrations';
import { LedgerContext } from '@/db/context';
import { readSummary, type Summary } from '@/db/summary';
import { PaperTheme } from '@/theme/theme';
import { light, palettes, space, type } from '@/theme/tokens';

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.center}>
      <Text accessibilityRole="alert" style={styles.message}>
        暂时无法打开批阅台
      </Text>
      <CapsuleButton label="重试" onPress={retry} />
    </View>
  );
}

function Loading() {
  return (
    <View style={styles.center}>
      <Text style={styles.message}>正在翻开账本…</Text>
    </View>
  );
}

function BureauNavigation() {
  const db = useSQLiteContext();
  const [summary, setSummary] = useState<Summary>();
  const [error, setError] = useState<Error>();
  const [lifetime, setLifetime] = useState(false);
  const [reply, setReply] = useState<ReplyData | null>(null);
  const { cloud, revision, notices } = useCloudSession(summary?.intro_step === 4);
  const { billing } = cloud;
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const result = await readSummary(db);
      const granted = await billing.hasLifetime();
      if (id === sequence.current) {
        setLifetime(granted);
        setSummary(result);
        if (result.intro_step !== 4) setReply(null);
      }
    } catch {
      if (id === sequence.current) setError(new Error('本地账本暂时无法读取'));
    }
  }, [billing, db]);

  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      sequence.current++;
      subscription.remove();
    };
  }, [refresh, revision]);

  useEffect(() => {
    if (!summary) return;
    const now = Date.now();
    const next = Math.min(monthBounds(now).end, summary.next_due ?? Infinity);
    const timer = setTimeout(refresh, Math.min(2_000_000_000, Math.max(50, next - now)));
    return () => clearTimeout(timer);
  }, [summary, refresh]);

  if (error) throw error;
  if (!summary) return <Loading />;
  const ready = summary.intro_step === 4;
  const night = lifetime && summary.theme === 'dark';
  const c = night ? palettes.dark : palettes.light;
  const navigation = night ? DarkTheme : DefaultTheme;
  return (
    <LedgerContext.Provider value={{ summary, lifetime, billing, refresh, reply, setReply }}>
      <CloudContext.Provider value={cloud}>
        <PaperTheme.Provider value={c}>
          <ThemeProvider
            value={{
              ...navigation,
              colors: {
                background: c.paper,
                card: c.paper,
                border: c.hairline,
                text: c.ink,
                primary: c.ink,
                notification: c.warmInk,
              },
            }}
          >
            <StatusBar style={night ? 'light' : 'dark'} />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.paper } }}>
              <Stack.Protected guard={!ready}>
                <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
              </Stack.Protected>
              <Stack.Protected guard={ready}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="new-slip" options={{ presentation: 'modal' }} />
                <Stack.Screen name="chamber" options={{ presentation: 'modal' }} />
                <Stack.Screen name="friends" options={{ presentation: 'modal' }} />
                <Stack.Screen name="guide" options={{ presentation: 'modal' }} />
              </Stack.Protected>
            </Stack>
            {ready && <CloudNotice {...notices} />}
          </ThemeProvider>
        </PaperTheme.Provider>
      </CloudContext.Provider>
    </LedgerContext.Provider>
  );
}

export default function RootLayout() {
  useEffect(() => {
    void setAudioModeAsync({ interruptionMode: 'mixWithOthers' }).catch(() => {});
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SQLiteProvider databaseName={storage.database} onInit={migrate}>
        <BureauNavigation />
      </SQLiteProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: light.paper },
  center: { flex: 1, justifyContent: 'center', backgroundColor: light.paper, gap: space.side },
  message: { ...type.body, color: light.ink, textAlign: 'center' },
});
