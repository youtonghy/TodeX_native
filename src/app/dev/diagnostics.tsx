import { Redirect, Stack } from 'expo-router';
import { Button, Card, Chip, Spinner, Typography } from 'heroui-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { runDiagnostics, type DiagnosticResult } from '../../dev/diagnostics';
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
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
        <Typography.Paragraph color="muted">
          {appliedPolyfills.length
            ? t('diagnostics.polyfills', { list: appliedPolyfills.join(', ') })
            : t('diagnostics.noPolyfills')}
        </Typography.Paragraph>
        <Button onPress={run} isDisabled={running}>
          {running ? <Spinner size="sm" /> : t('diagnostics.run')}
        </Button>
        {results ? (
          <Typography.Heading type="h4">
            {failed ? t('diagnostics.failed', { failed, count: results.length }) : t('diagnostics.passed', { count: results.length })}
          </Typography.Heading>
        ) : null}
        {results?.map((result) => (
          <Card key={result.name} variant="secondary">
            <Card.Body className="gap-1">
              <View className="flex-row items-center justify-between gap-2">
                <Card.Title className="flex-1">{result.name}</Card.Title>
                <Chip size="sm" color={result.ok ? 'success' : 'danger'}>
                  {result.durationMs !== undefined ? `${result.durationMs} ms` : result.ok ? 'OK' : 'FAIL'}
                </Chip>
              </View>
              {result.detail ? <Card.Description>{result.detail}</Card.Description> : null}
            </Card.Body>
          </Card>
        ))}
      </ScrollView>
    </>
  );
}
