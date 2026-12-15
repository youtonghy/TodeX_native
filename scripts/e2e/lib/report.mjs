import { writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const XML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = (value) => String(value)
  // Control characters have no place in XML 1.0, escaped or not.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/[&<>"']/g, (char) => XML_ENTITIES[char]);
const seconds = (ms) => (ms / 1000).toFixed(1);

/**
 * Writes `junit.xml` (one suite per device, for CI) and `summary.json` into
 * the run's directory. A result is `{ flow, status: 'passed' | 'failed' |
 * 'skipped', ms, message?, step?, artifacts }`.
 */
export async function writeReport(dir, { startedAt, locale, app, devices }) {
  const files = (artifacts) => artifacts.map((path) => relative(dir, path));
  const suites = devices.map(({ kind, label, results }) => {
    const count = (status) => results.filter((result) => result.status === status).length;
    const cases = results.map((result) => {
      const body = result.status === 'failed'
        ? `<failure message="${xml(result.message.split('\n')[0])}">${xml([result.step && `Step: ${result.step}`, result.message, ...files(result.artifacts)].filter(Boolean).join('\n'))}</failure>`
        : result.status === 'skipped' ? `<skipped message="${xml(result.message ?? '')}"/>` : '';
      return `    <testcase classname="e2e.${kind}" name="${xml(result.flow)}" time="${seconds(result.ms)}">${body}</testcase>`;
    });
    const time = seconds(results.reduce((sum, result) => sum + result.ms, 0));
    return [`  <testsuite name="${xml(`${kind} (${label})`)}" tests="${results.length}" failures="${count('failed')}" skipped="${count('skipped')}" time="${time}">`, ...cases, '  </testsuite>'].join('\n');
  });
  await writeFile(join(dir, 'junit.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${suites.join('\n')}\n</testsuites>\n`);
  await writeFile(join(dir, 'summary.json'), `${JSON.stringify({
    startedAt: startedAt.toISOString(),
    locale,
    app,
    devices: devices.map(({ kind, label, results }) => ({ kind, label, results: results.map((result) => ({ ...result, artifacts: files(result.artifacts) })) })),
  }, null, 2)}\n`);
}
