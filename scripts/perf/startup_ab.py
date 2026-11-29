"""Alternates two iOS builds, measuring a cold start of each under the same host load.

Usage: python3 -I scripts/perf/startup_ab.py <out-dir> <old.app> <new.app> [rounds]
Needs TODEX_PERF_IOS_UDID; both builds measurement builds (EXPO_PUBLIC_PERF_PROBE=1),
ad-hoc signed. Each round installs one, launches it once to settle, then measures a
second cold start (the JS blocks, link open times, first-frame and list marks), and
the same for the other, with the host's 1-minute load at the time.
"""
import json, os, re, subprocess as sp, sys, time
from pathlib import Path
U = os.environ['TODEX_PERF_IOS_UDID']; B = 'com.youtonghy.todex'
APPS = {'old': sys.argv[2], 'new': sys.argv[3]}
ROUNDS = int(sys.argv[4]) if len(sys.argv) > 4 else 6
out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
log = out / 'probe.log'
f = log.open('w')
proc = sp.Popen(['xcrun', 'simctl', 'spawn', U, 'log', 'stream', '--level', 'info', '--predicate', 'subsystem == "com.facebook.react.log"'], stdout=f, stderr=sp.DEVNULL)
time.sleep(2)
def launch():
    sp.run(['xcrun', 'simctl', 'terminate', U, B], capture_output=True)
    sp.run(['xcrun', 'simctl', 'launch', U, B, '-AppleLanguages', '(en)', '-AppleLocale', 'en_US'], check=True, stdout=sp.DEVNULL)
records = []
try:
    for round_ in range(1, ROUNDS + 1):
        for label, app in APPS.items():
            sp.run(['xcrun', 'simctl', 'terminate', U, B], capture_output=True)
            sp.run(['xcrun', 'simctl', 'install', U, app], check=True)
            launch(); time.sleep(7)
            f.flush(); offset = log.stat().st_size
            load = sp.check_output(['sysctl', '-n', 'vm.loadavg'], text=True).split()[1]
            launch(); time.sleep(7)
            f.flush()
            with log.open() as h:
                h.seek(offset); lines = [l.split('[perf] ', 1)[1].rstrip() for l in h if '[perf] ' in l]
            vals = lambda p: [int(m.group(1)) for l in lines if (m := re.search(p, l))]
            at = lambda prefix: next((float(m.group(1)) for l in lines if l.startswith(prefix) and (m := re.search(r't=([\d.]+)s', l))), None)
            first, shown = at('app first frame'), at('list shown')
            rec = {'round': round_, 'build': label, 'load1': float(load), 'blocks': vals(r'js (?:block|paused) (\d+) ms'), 'opens': vals(r'link .* open (\d+) ms'),
                   'list_shown_after_first_frame_ms': round((shown - first) * 1000) if first is not None and shown is not None else None}
            (out / f'{label}-{round_}.perf').write_text('\n'.join(lines) + '\n')
            records.append(rec); print(json.dumps(rec), flush=True)
finally:
    proc.terminate(); f.close()
    (out / 'records.json').write_text(json.dumps(records, indent=2))
