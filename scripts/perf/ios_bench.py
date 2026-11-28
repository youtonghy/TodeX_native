"""iOS simulator measurements for the recheck follow-up: cold starts and chat opens.

Usage: python3 -I scripts/perf/ios_bench.py <label> <out-dir> [chats]
(see docs/performance-measurement.md for the environment and fixtures)
Runs, against whatever build is installed:
  start x4          cold process, 7 s window
  A, B-weak, E, M x5  history cache off, one process each: the short control, the 48-turn
                    conversation behind the weak-network proxy (TODEX_PERF_WEAK_FLAG), the
                    80-line code block, and the relayed 96-turn conversation with three swipes
  C-cold x5         history cache off; each in a new process (first) and again in it (repeat)
  C-warm x5         cache on, same process, after one fill
  M-warm-scroll x5  cache on, the relayed 96-turn conversation, three swipes
Every window's [perf] lines are kept under <out-dir>/<label>/.
"""
import hashlib
import json
import os
import re
import subprocess as sp
import sys
import time
from pathlib import Path

# The simulator and the fixtures' scenario files (conversation ids by title / key) come from the environment.
UDID = os.environ['TODEX_PERF_IOS_UDID']
BUNDLE = 'com.youtonghy.todex'
DIRECT = Path(os.environ['TODEX_PERF_DIRECT_SCENARIOS'])
# A file the weak-network proxy in front of the direct backend checks: present, it delays and limits.
WEAK = Path(os.environ['TODEX_PERF_WEAK_FLAG'])
MESH = Path(os.environ['TODEX_PERF_MESH_SCENARIOS'])


def axe(*args):
    return sp.check_output(['axe', *map(str, args), '--udid', UDID], text=True, stderr=sp.DEVNULL, timeout=20)


def nodes():
    def walk(items):
        for node in items:
            yield node
            yield from walk(node.get('children', []))
    return list(walk(json.loads(axe('describe-ui', '--minimal-keys'))))


def tap(pattern):
    for node in nodes():
        if re.search(pattern, node.get('AXLabel') or '', re.I):
            frame = node['frame']
            x, y = frame['x'] + frame['width'] / 2, frame['y'] + frame['height'] / 2
            if 0 < x < 403 and 5 < y < 863:
                axe('tap', '-x', x, '-y', y)
                return
    raise RuntimeError('missing control ' + pattern)


def openurl(route):
    sp.run(['xcrun', 'simctl', 'openurl', UDID, 'todex://' + route], check=True, stdout=sp.DEVNULL)


def relaunch():
    sp.run(['xcrun', 'simctl', 'terminate', UDID, BUNDLE], capture_output=True)
    sp.run(['xcrun', 'simctl', 'launch', UDID, BUNDLE, '-AppleLanguages', '(en)', '-AppleLocale', 'en_US'], check=True, stdout=sp.DEVNULL)


def profiles():
    data = sp.check_output(['xcrun', 'simctl', 'get_app_container', UDID, BUNDLE, 'data'], text=True).strip()
    manifest = next(Path(data).rglob('RCTAsyncLocalStorage_V1/manifest.json'))
    key = 'todex.native.backends.v1'
    stored = json.loads(manifest.read_text()).get(key) or (manifest.parent / hashlib.md5(key.encode()).hexdigest()).read_text()
    return json.loads(stored)


class Probe:
    """The app's [perf] lines, read from the simulator's log stream."""

    def __init__(self, path):
        self.path = path
        self.file = path.open('w')
        self.proc = sp.Popen(['xcrun', 'simctl', 'spawn', UDID, 'log', 'stream', '--level', 'info',
                              '--predicate', 'subsystem == "com.facebook.react.log"'], stdout=self.file, stderr=sp.DEVNULL)
        time.sleep(2)

    def mark(self):
        self.file.flush()
        return self.path.stat().st_size

    def since(self, offset):
        self.file.flush()
        with self.path.open() as handle:
            handle.seek(offset)
            return [line.rstrip() for line in handle if '[perf]' in line]

    def stop(self):
        self.proc.terminate()
        self.file.close()


def values(lines, pattern):
    return [int(match.group(1)) for line in lines if (match := re.search(pattern, line))]


def blocks(lines):
    return values(lines, r'js (?:block|paused) (\d+) ms')


def wait_for(probe, offset, pattern, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if values(probe.since(offset), pattern):
            return True
        time.sleep(0.1)
    return False


def set_cache(enabled):
    openurl('settings')
    time.sleep(1.2)
    label = lambda: next(n['AXLabel'] for n in nodes() if n.get('type') == 'Button' and (n.get('AXLabel') or '').startswith('On-device history cache,'))
    if ('Off' not in label()) != enabled:
        tap('^Cache recent conversations')
        time.sleep(0.5)
    assert ('Off' not in label()) == enabled
    relaunch()
    time.sleep(7)


def main():
    label, out = sys.argv[1], Path(sys.argv[2])
    folder = out / label
    folder.mkdir(parents=True, exist_ok=True)
    probe = Probe(folder / 'probe.log')
    records = []

    def keep(case, lines, extra):
        record = {'case': case, 'block': blocks(lines), **extra}
        (folder / f'{case}.perf').write_text('\n'.join(lines) + '\n')
        records.append(record)
        print(json.dumps(record), flush=True)

    try:
        # Cold starts (skipped with a third argument, `chats`).
        for index in range(1, 5 if len(sys.argv) < 4 else 1):
            offset = probe.mark()
            relaunch()
            time.sleep(7)
            lines = probe.since(offset)
            keep(f'start-{index}', lines, {'opens': values(lines, r'link .* open (\d+) ms')})

        if len(sys.argv) >= 4:
            # In English, as the start-ups would have launched it: the controls are found by label.
            relaunch()
            time.sleep(7)
        backend = {p['name']: p['id'] for p in profiles()}
        direct = json.loads(DIRECT.read_text())
        scenarios = direct['scenarios']
        scenarios = scenarios.values() if isinstance(scenarios, dict) else scenarios
        scenarios = list(scenarios)
        route_of = {key: f"c/{backend['iOS-PERF-Direct']}/{next(s['id'] for s in scenarios if s['title'].startswith('PERF ' + key))}" for key in 'ABCE'}
        c_id = next(s['id'] for s in scenarios if s['title'].startswith('PERF C'))
        mesh = json.loads(MESH.read_text())
        m_id = next(c['id'] for c in next(n for n in mesh['nodes'] if n['port'] == 17447)['conversations'] if c['key'] == 'long')
        c_route = f"c/{backend['iOS-PERF-Direct']}/{c_id}"
        m_route = f"c/{backend['Perf Mesh B']}/{m_id}"

        def open_chat(case, route, seconds, swipe=False):
            offset = probe.mark()
            started = time.time()
            openurl(route)
            if not wait_for(probe, offset, r'chat first rows (\d+) ms', 14):
                raise RuntimeError(case + ': no first rows')
            if swipe:
                time.sleep(0.4)
                for _ in range(3):
                    axe('swipe', '--start-x', 178, '--start-y', 285, '--end-x', 178, '--end-y', 672, '--duration', '.34')
                    time.sleep(0.2)
            time.sleep(max(0.2, started + seconds - time.time()))
            lines = probe.since(offset)
            keep(case, lines, {
                'first': values(lines, r'chat first rows (\d+) ms')[0],
                'history': values(lines, r'chat history (?:from journal|after cache) (\d+) ms'),
                'cache': [line.split('[perf] ')[1] for line in lines if '[perf] chat cache' in line],
            })
            axe('tap', '--label', 'Back', '--element-type', 'Button')
            time.sleep(0.8)

        set_cache(False)
        for key, weak, seconds, swipe in (('A', False, 4, False), ('B-weak', True, 6, False), ('E', False, 4, False), ('M', False, 8, True)):
            relaunch()
            time.sleep(7)
            route = m_route if key == 'M' else route_of[key[0]]
            try:
                if weak:
                    WEAK.touch()
                for index in range(1, 6):
                    open_chat(f'{key}-cold-{index}', route, seconds, swipe)
            finally:
                WEAK.unlink(missing_ok=True)
        for index in range(1, 6):
            relaunch()
            time.sleep(7)
            open_chat(f'C-cold-first-{index}', c_route, 5)
            open_chat(f'C-cold-repeat-{index}', c_route, 5)

        set_cache(True)
        open_chat('C-fill', c_route, 5)
        for index in range(1, 6):
            open_chat(f'C-warm-{index}', c_route, 5)
        open_chat('M-fill', m_route, 8)
        for index in range(1, 6):
            open_chat(f'M-warm-scroll-{index}', m_route, 8, swipe=True)
    finally:
        probe.stop()
        target = folder / 'records.json'
        previous = json.loads(target.read_text()) if target.exists() else []
        done = {r['case'] for r in records}
        target.write_text(json.dumps([r for r in previous if r['case'] not in done] + records, indent=2))


if __name__ == '__main__':
    main()
