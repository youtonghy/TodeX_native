import { Redirect, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { runDiagnostics, type DiagnosticResult } from '../../dev/diagnostics';
import { Tag } from '../../components/tag';
import { Button, ButtonSpinner, ButtonText } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Heading } from '../../components/ui/heading';
import { Text } from '../../components/ui/text';
import { useT } from '../../i18n';
import { appliedPolyfills } from '../../platform/polyfills';

/** Development-only: runs the runtime checks and shared protocol vectors on this device's engine. */
export default function DiagnosticsScreen() {
  const t = useT();
  const [results, setResults] = useState<DiagnosticResult[] | null>(null);
  const [running, setRunning] = useState(false);

  if (!__DEV__) return <Redirect href="/" />;

  const run = () => {
    setRunning(true);
    // Let the spinner render before the synchronous crypto work blocks the thread.
    setTimeout(() => {
      setResults(runDiagnostics());
      setRunning(false);
    }, 50);
  };
  const failed = results?.filter((result) => !result.ok).length ?? 0;

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('diagnostics.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-4 p-4">
        <Text className="text-text-secondary">
          {appliedPolyfills.length
            ? t('diagnostics.polyfills', { list: appliedPolyfills.join(', ') })
            : t('diagnostics.noPolyfills')}
        </Text>
        <Button onPress={run} isDisabled={running}>
          {running ? <ButtonSpinner /> : <ButtonText>{t('diagnostics.run')}</ButtonText>}
        </Button>
        {results ? (
          <Heading size="lg">
            {failed ? t('diagnostics.failed', { failed, count: results.length }) : t('diagnostics.passed', { count: results.length })}
          </Heading>
        ) : null}
        {results?.map((result) => (
          <Card key={result.name} size="sm" className="gap-1">
            <View className="flex-row items-center justify-between gap-2">
              <Text weight="medium" className="flex-1">{result.name}</Text>
              <Tag tone={result.ok ? 'success' : 'danger'}>
                {result.durationMs !== undefined ? `${result.durationMs} ms` : result.ok ? 'OK' : 'FAIL'}
              </Tag>
            </View>
            {result.detail ? <Text variant="body-2" className="text-text-secondary">{result.detail}</Text> : null}
          </Card>
        ))}
      </ScrollView>
    </>
  );
}
