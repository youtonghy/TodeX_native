"""Samples iOS simulator cold starts with Instruments' Time Profiler and sorts each JS block's samples.

Usage: python3 -I scripts/perf/startup_trace.py <out-dir> [runs]
Needs TODEX_PERF_IOS_UDID and a measurement build (EXPO_PUBLIC_PERF_PROBE=1) installed.

Per run: Time Profiler records every process for 9 s, the app is launched once it is
ready, and the [perf] lines come from the simulator's log stream. Each `js block` the
probe reported (and the span from launch to the first frame) becomes a window; the
app's samples in it are counted per thread and sorted by what their stacks hold.
Hermes bytecode carries no function names, so JavaScript shows as the interpreter:
the probe's marks say which JavaScript ran.
"""
import collections
import datetime
import json
import os
import re
import subprocess as sp
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

UDID = os.environ['TODEX_PERF_IOS_UDID']
BUNDLE = 'com.youtonghy.todex'

# Checked in order; a sample counts once per category its stack matches.
CATEGORIES = [
    ('interpreter', r'hermes::vm::Interpreter|hermes::vm::Callable::call|hermes::vm::runBytecode'),
    ('gc', r'HadesGC|GenGC|collectGarbage|hermes::vm::GCBase'),
    ('module_load', r'RuntimeModule|lazyCompile|hermes::hbc::|BCProvider|createModule|requireModule'),
    ('fabric_render', r'facebook::react::(UIManager|ShadowTree|ShadowNode|Differentiator|RootShadowNode|ConcreteComponentDescriptor|ComponentDescriptor)'),
    ('yoga', r'yoga::|YGNode'),
    ('text_layout', r'TextLayoutManager|ParagraphShadowNode|NSText(Layout|Storage|Container)|CTLine|CTTypesetter|NSAttributedString|NSLayoutManager|CoreText'),
    ('mount', r'RCTMountingManager|RCTPerformMountInstructions|RCTComponentViewRegistry'),
    ('turbo_module', r'TurboModule|ObjCTurboModule|invokeObjCMethod|RCTModuleMethod|JSIExecutor::callNativeModules'),
    ('secure_store', r'SecureStore|SecItem'),
    ('async_storage', r'AsyncStorage|RNCAsyncStorage'),
    ('uniwind', r'[Uu]niwind'),
    ('reanimated', r'[Rr]eanimated|worklets'),
    ('svg', r'RNSVG'),
    ('json', r'JSONParse|JSONLexer|hermes::vm::.*JSON'),
]


def run(out, index):
    trace = out / f'start-{index}.trace'
    probe_path = out / f'start-{index}.log'
    sp.run(['xcrun', 'simctl', 'terminate', UDID, BUNDLE], capture_output=True)
    time.sleep(1.5)
    probe_file = probe_path.open('w')
    stream = sp.Popen(['xcrun', 'simctl', 'spawn', UDID, 'log', 'stream', '--level', 'info', '--style', 'syslog',
                       '--predicate', 'subsystem == "com.facebook.react.log"'], stdout=probe_file, stderr=sp.DEVNULL)
    capture = (out / f'start-{index}.capture').open('w')
    record = sp.Popen(['xcrun', 'xctrace', 'record', '--template', 'Time Profiler', '--device', UDID, '--all-processes',
                       '--time-limit', '9s', '--output', str(trace), '--no-prompt'], stdout=capture, stderr=capture)
    for _ in range(80):
        if 'Ctrl-C to stop' in (out / f'start-{index}.capture').read_text(errors='replace'):
            break
        if record.poll() is not None:
            raise RuntimeError('xctrace stopped before recording')
        time.sleep(0.25)
    time.sleep(0.5)
    launched = datetime.datetime.now().astimezone()
    sp.run(['xcrun', 'simctl', 'launch', UDID, BUNDLE, '-AppleLanguages', '(en)', '-AppleLocale', 'en_US'], check=True, stdout=sp.DEVNULL)
    record.wait(timeout=60)
    stream.terminate()
    probe_file.close()
    capture.close()
    toc = out / f'start-{index}-toc.xml'
    stacks = out / f'start-{index}-stacks.xml'
    sp.run(['xcrun', 'xctrace', 'export', '--input', str(trace), '--toc', '--output', str(toc)], check=True)
    sp.run(['xcrun', 'xctrace', 'export', '--input', str(trace), '--xpath',
            '/trace-toc/run[@number="1"]/data/table[@schema="time-profile"]', '--output', str(stacks)], check=True)
    return summarize(probe_path, toc, stacks, launched)


def probe_lines(path):
    """`(wall-clock time, text)` of each [perf] line (syslog style: a local timestamp first)."""
    lines = []
    for line in path.read_text(errors='replace').splitlines():
        if '[perf] ' not in line:
            continue
        match = re.match(r'(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+)([+-]\d{4})', line)
        if not match:
            continue
        stamp = datetime.datetime.strptime(match[1][:26] + match[2], '%Y-%m-%d %H:%M:%S.%f%z')
        lines.append((stamp, line.split('[perf] ', 1)[1].strip()))
    return lines


def summarize(probe_path, toc, stacks, launched):
    start = datetime.datetime.fromisoformat(ET.parse(toc).find('.//start-date').text)
    lines = probe_lines(probe_path)
    offset = lambda stamp: (stamp - start).total_seconds()
    windows = []
    first_frame = next((stamp for stamp, text in lines if text.startswith('app first frame')), None)
    bundle = next((stamp for stamp, text in lines if text.startswith('bundle evaluating')), None)
    if first_frame:
        windows.append(('launch to first frame', offset(launched), offset(first_frame)))
    for stamp, text in lines:
        match = re.match(r'js (?:block|paused) (\d+) ms', text)
        if match and int(match[1]) >= 100:
            end = offset(stamp)
            windows.append((f'js block {match[1]} ms', end - int(match[1]) / 1000, end))
    tree = ET.parse(stacks)
    by_id = {node.get('id'): node for node in tree.iter() if node.get('id')}
    resolve = lambda node: by_id[node.get('ref')] if node is not None and node.get('ref') else node
    samples = []
    for row in tree.iter('row'):
        process = resolve(row.find('process'))
        if process is None or 'TodeX' not in (process.get('fmt') or ''):
            continue
        at = int(resolve(row.find('sample-time')).text) / 1e9
        thread = resolve(row.find('thread')).get('fmt', '')
        kind = 'js' if 'JavaScript' in thread else 'main' if 'Main Thread' in thread else 'other'
        backtrace = resolve(row.find('tagged-backtrace')) or resolve(row.find('backtrace'))
        frames = [resolve(frame).get('name', '') for frame in (backtrace if backtrace is not None else []) if frame.tag == 'frame']
        samples.append((at, kind, frames))
    report = {'marks': [(round(offset(stamp) * 1000), text) for stamp, text in lines][:80],
              'bundle_evaluating_ms_after_launch': round((bundle - launched).total_seconds() * 1000) if bundle else None,
              'first_frame_ms_after_launch': round((first_frame - launched).total_seconds() * 1000) if first_frame else None,
              'windows': []}
    for label, begin, end in windows:
        counts = collections.defaultdict(collections.Counter)
        leaves = collections.Counter()
        for at, kind, frames in samples:
            if not begin <= at <= end:
                continue
            counts[kind]['samples'] += 1
            joined = '\n'.join(frames)
            matched = False
            for name, pattern in CATEGORIES:
                if re.search(pattern, joined):
                    counts[kind][name] += 1
                    matched = True
            if kind == 'js' and not matched and frames:
                leaves[frames[0][:90]] += 1
        report['windows'].append({'window': label, 'from_ms': round(begin * 1000), 'to_ms': round(end * 1000),
                                  'threads': {kind: dict(counter) for kind, counter in counts.items()},
                                  'js_unsorted_leaves': leaves.most_common(12)})
    return report


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    runs = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    reports = []
    for index in range(1, runs + 1):
        report = run(out, index)
        reports.append(report)
        print(json.dumps({key: report[key] for key in ('bundle_evaluating_ms_after_launch', 'first_frame_ms_after_launch')}), flush=True)
        for window in report['windows']:
            print(json.dumps(window), flush=True)
    (out / 'summary.json').write_text(json.dumps(reports, indent=2))


if __name__ == '__main__':
    main()
