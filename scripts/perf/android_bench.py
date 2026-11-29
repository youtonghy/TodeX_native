"""Android emulator measurements for the recheck follow-up.

Usage: python3 -I scripts/perf/android_bench.py <label> <out-dir>
(see docs/performance-measurement.md for the environment and fixtures)
Against the installed build:
  start x4         cold process; the JS blocks of its first 8 s
  A, B-weak, M x5  history cache off, one process each: the short control, the 48-turn
                   conversation behind the weak-network proxy (TODEX_PERF_WEAK_FLAG), and the
                   device group's 96-turn conversation
  C-cold x5        history cache off; each in a new process (first) and again in it (repeat)
  C-warm x5        cache on, same process, after one fill
TODEX_PERF_ONLY (comma separated: start, A, B-weak, M, C-cold, C-warm) runs only those parts.
Each window's [perf] lines are kept under <out-dir>/<label>/.
"""
import json
import os
import re
import subprocess as sp
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

ADB = ['adb', '-s', os.environ.get('TODEX_PERF_ANDROID_SERIAL', 'emulator-5554')]
PKG = 'com.youtonghy.todex'
TARGET = 'Long Markdown reply'
# A file the weak-network proxy in front of the direct backend checks: present, it delays and limits.
WEAK = Path(os.environ['TODEX_PERF_WEAK_FLAG'])
# Only these parts when set (comma separated: start, A, B-weak, M, C-cold, C-warm).
ONLY = set(filter(None, os.environ.get('TODEX_PERF_ONLY', '').split(',')))
wanted = lambda part: not ONLY or part in ONLY


def shell(*args):
    return sp.check_output(ADB + ['shell', *args], text=True)


def nodes():
    for attempt in range(4):
        try:
            return dump()
        except (ET.ParseError, sp.CalledProcessError, ValueError):
            time.sleep(0.5)
    return dump()


def dump():
    shell('uiautomator', 'dump', '/sdcard/perf-ui.xml')
    xml = sp.check_output(ADB + ['exec-out', 'cat', '/sdcard/perf-ui.xml'], text=True)
    shell('rm', '-f', '/sdcard/perf-ui.xml')
    start, end = xml.find('<?xml'), xml.rfind('</hierarchy>') + 12
    if start < 0:
        raise ValueError('no layout')
    return list(ET.fromstring(xml[start:end]).iter('node'))


def label(node):
    return node.get('content-desc') or node.get('text') or ''


def hit(node):
    x, y, a, b = map(int, re.findall(r'[0-9]+', node.get('bounds')))
    shell('input', 'tap', str((x + a) // 2), str((y + b) // 2))


def touch(text):
    hit(next(n for n in nodes() if label(n) == text))


def marker(text):
    shell('log', '-t', 'PerfCase', text)


def perf_since(key, pid):
    log = sp.check_output(ADB + ['logcat', '-d', '-v', 'epoch', '-s', 'PerfCase:I', 'ReactNativeJS:I'], text=True, errors='replace')
    parts = re.split(r'PerfCase\s*:\s*' + re.escape(key) + r'\s*\n', log)
    assert len(parts) > 1, 'missing marker ' + key
    lines = []
    for line in parts[-1].splitlines():
        bits = line.split()
        if '[perf] ' in line and len(bits) > 2 and bits[1] == pid:
            lines.append(line.split('[perf] ', 1)[1])
    return lines


def values(lines, pattern):
    return [int(m.group(1)) for line in lines if (m := re.search(pattern, line))]


def pid():
    return sp.run(ADB + ['shell', 'pidof', PKG], capture_output=True, text=True).stdout.strip()


def restart(key):
    shell('am', 'force-stop', PKG)
    marker(key)
    shell('am', 'start', '-n', PKG + '/.MainActivity')
    time.sleep(8)
    return pid()


def cache(enabled):
    touch('Settings')
    time.sleep(0.8)
    switch = lambda: [n for n in nodes() if n.get('class') == 'android.widget.Switch' and label(n).startswith('Cache recent')][-1]
    if (switch().get('checked') == 'true') != enabled:
        hit(switch())
        time.sleep(0.65)
    assert (switch().get('checked') == 'true') == enabled
    touch('Navigate up')
    time.sleep(0.6)


def search(query):
    field = next(n for n in nodes() if n.get('class') == 'android.widget.EditText' and 'Search' in label(n))
    hit(field)
    time.sleep(0.25)
    shell('input', 'keycombination', 'KEYCODE_CTRL_LEFT', 'KEYCODE_A')
    shell('input', 'keyevent', 'KEYCODE_DEL')
    shell('input', 'text', query.replace(' ', '%s'))
    time.sleep(0.6)
    shell('input', 'keyevent', '111')
    time.sleep(0.65)


def main():
    label_, out = sys.argv[1], Path(sys.argv[2])
    folder = out / label_
    folder.mkdir(parents=True, exist_ok=True)
    records = []

    def keep(case, lines, extra):
        record = {'case': case, 'block': values(lines, r'js (?:block|paused) (\d+) ms'), **extra}
        (folder / f'{case}.perf').write_text('\n'.join(lines) + '\n')
        records.append(record)
        print(json.dumps(record), flush=True)

    def open_c(case, process, target=TARGET):
        # A device group's node may still be loading its list.
        for _ in range(10):
            rows = [n for n in nodes() if n.get('class') == 'android.widget.Button' and target in label(n)]
            if rows:
                break
            time.sleep(1)
        assert len(rows) == 1, f'{case}: {len(rows)} targets'
        marker(case)
        hit(rows[0])
        time.sleep(6)
        lines = perf_since(case, process)
        first = values(lines, r'chat first rows (\d+) ms')
        assert len(first) == 1, f'{case}: first rows {first}'
        keep(case, lines, {'first': first[0], 'cache': [l for l in lines if l.startswith('chat cache')]})
        shell('input', 'keyevent', '4')
        time.sleep(0.8)

    try:
        for index in range(1, 5 if wanted('start') else 1):
            key = f'start-{index}'
            process = restart(key)
            lines = perf_since(key, process)
            keep(key, lines, {'opens': values(lines, r'link .* open (\d+) ms')})
        cache(False)
        for key, target, weak in (('A', 'Short control', False), ('B-weak', '48 short', True), ('M', 'Mesh B Long', False)):
            if not wanted(key):
                continue
            process = restart(f'{key}-cold-start')
            search(target)
            try:
                if weak:
                    WEAK.touch()
                for index in range(1, 6):
                    open_c(f'{key}-cold-{index}', process, target)
            finally:
                WEAK.unlink(missing_ok=True)
        for index in range(1, 6 if wanted('C-cold') else 1):
            process = restart(f'C-cold-start-{index}')
            search(TARGET)
            open_c(f'C-cold-first-{index}', process)
            open_c(f'C-cold-repeat-{index}', process)
        if wanted('C-warm'):
            cache(True)
            process = restart('C-warm-start')
            search(TARGET)
            open_c('C-fill', process)
            for index in range(1, 6):
                open_c(f'C-warm-{index}', process)
    finally:
        (folder / 'records.json').write_text(json.dumps(records, indent=2))


if __name__ == '__main__':
    main()
