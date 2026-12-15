// A throwaway todex-agentd with demo data, for pairing a simulator or a
// device and tuning screens without touching a real backend:
//
//   node scripts/demo-backend.mjs start     # 127.0.0.1:7445, device auth on
//   (add http://127.0.0.1:7445 in the app and request verification)
//   node scripts/demo-backend.mjs approve   # approves every waiting pairing request
//   node scripts/demo-backend.mjs seed      # workspaces, conversations, turns
//   node scripts/demo-backend.mjs stop
//
// It runs a copy of ../TodeX_backend's debug build (`cargo build` there
// first; TODEX_BACKEND_DIR overrides the path) on its own data directory
// (TODEX_DEMO_DIR, default /tmp/todex-demo; TODEX_DEMO_PORT, default 7445),
// so the backend checkout can rebuild and a real backend keeps running.
// The agent is the backend's test fixture for Antigravity's CLI, patched to
// answer every ordinary prompt with a Markdown reply, a thought and two tool
// calls; no agent CLI or API key is needed. Its special prompts shape a turn:
// PERMISSION waits on a permission card, FAIL <text> fails, HANG keeps running.
//
// History is end to end encrypted to the devices registered when a
// conversation is created, so pair first, then seed. Seeding runs the backend
// with device auth off (loopback only) so this script can call the API without
// a device key, then restarts it with auth on: a paired app's sealed link does
// not work with auth off. That restart ends the HANG turn and the PERMISSION
// wait, the way any backend restart does.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = resolve(process.env.TODEX_BACKEND_DIR ?? join(root, '..', 'TodeX_backend'));
const demoDir = resolve(process.env.TODEX_DEMO_DIR ?? '/tmp/todex-demo');
const port = Number(process.env.TODEX_DEMO_PORT ?? 7445);
const api = `http://127.0.0.1:${port}/v2`;
const bin = join(demoDir, 'bin', 'todex-agentd');
const agent = join(demoDir, 'fixture', 'agy');
const dataDir = join(demoDir, 'data');
const workspaceRoot = join(demoDir, 'workspaces');
const pidFile = join(demoDir, 'agentd.pid');

const WORKSPACES = [
  { name: 'todex-native', groupId: 'grp_demo_todex', groupName: 'TodeX', tags: ['mobile'] },
  { name: 'todex-backend', groupId: 'grp_demo_todex', groupName: 'TodeX', tags: ['rust'] },
  { name: 'landing-site', tags: ['web'] },
  { name: 'ml-notes' },
];

/** Conversations per workspace (null: no workspace), each a list of prompts sent in turn. */
const CONVERSATIONS = [
  { workspace: 'todex-native', title: 'Foldable layout pass', prompts: ['Check how the app lays out on a foldable phone', 'Now the cover screen with the keyboard up'] },
  { workspace: 'todex-native', title: 'Composer keyboard shortcuts', prompts: ['Why does Return insert a new line on iPad?', 'PERMISSION'] },
  { workspace: 'todex-native', title: 'Release build crash on launch', prompts: ['FAIL The agent exited with code 1 before answering.'] },
  { workspace: 'todex-backend', title: 'Journal compaction benchmark', prompts: ['Profile the journal compaction on 10k events', 'HANG'] },
  { workspace: 'todex-backend', title: 'Mesh relay tickets', prompts: ['Explain how relay tickets expire'] },
  { workspace: 'landing-site', title: 'Hero section copy', prompts: ['Tighten the hero copy', 'Make the call to action shorter', 'Check the page on a narrow screen'] },
  { workspace: 'ml-notes', title: 'Summarise attention paper', prompts: ['Summarise the attention paper in five bullets'] },
  { workspace: null, title: 'Quick shell question', prompts: ['How do I list the largest files in a folder?'] },
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

function running() {
  if (!existsSync(pidFile)) return null;
  const pid = Number(readFileSync(pidFile, 'utf8'));
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

async function stop() {
  const pid = running();
  if (!pid) return;
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 50 && running(); i += 1) await sleep(100);
  if (running()) fail(`todex-agentd (pid ${pid}) did not stop`);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Copies the backend's binary and agent fixture, the fixture patched for richer replies. */
function prepare() {
  const built = join(backendDir, 'target', 'debug', 'todex-agentd');
  const fixture = join(backendDir, 'tests', 'fixtures', 'agy_acp_fixture.py');
  if (!existsSync(built)) fail(`No backend build at ${built}: run \`cargo build\` in ${backendDir}.`);
  if (!existsSync(fixture)) fail(`No agent fixture at ${fixture}.`);
  for (const dir of ['bin', 'fixture', 'data']) mkdirSync(join(demoDir, dir), { recursive: true });
  for (const workspace of WORKSPACES) mkdirSync(join(workspaceRoot, workspace.name), { recursive: true });
  // A clone (APFS) or copy, so a rebuild in the backend checkout leaves the running binary alone.
  const clone = spawnSync('cp', ['-c', built, bin]);
  if (clone.status !== 0) copyFileSync(built, bin);
  chmodSync(bin, 0o755);
  writeFileSync(agent, patchFixture(readFileSync(fixture, 'utf8')));
  chmodSync(agent, 0o755);
}

function patchFixture(source) {
  const start = source.indexOf('    update("agent_thought_chunk", content={"type": "text", "text": "Thinking"})');
  const end = source.indexOf('    finish()', start);
  if (start < 0 || end < 0) fail('The agent fixture changed: update patchFixture in scripts/demo-backend.mjs.');
  const reply = [
    'Here is what I found about **" + text[:60] + "**:',
    '',
    '1. The sidebar is 280 pt wide, so an unfolded phone keeps about 390 pt for the chat.',
    '2. The workbench needs 640 pt beside the chat, so it opens over the chat there.',
    '3. Folding the phone narrows the window to the cover screen; the stack keeps its screens.',
    '',
    '```ts',
    'export function useWideLayout() {',
    '  const { width } = useWindowDimensions();',
    '  return { wide: width >= 640 };',
    '}',
    '```',
    '',
    'Next I would check the composer with the keyboard up on the cover screen.',
  ].join('\\n');
  const body = `    import uuid
    n = uuid.uuid4().hex[:6]
    update("agent_thought_chunk", content={"type": "text", "text": "Looking at the layout code and the window sizes it has to handle."})
    raw = {"CommandLine": "rg -n useWindowDimensions src", "WaitMsBeforeAsync": 5000}
    tool_call("tool_call", "run-" + n, "run_command", raw, "in_progress", tool_kind="execute", title="rg -n useWindowDimensions src")
    tool_call("tool_call_update", "run-" + n, "run_command", raw, "completed", tool_kind="execute", title="rg -n useWindowDimensions src",
              rawOutput={"output": "src/components/layout/use-wide-layout.ts:11:  const { width } = useWindowDimensions();", "exit_code": 0})
    read = {"AbsolutePath": os.path.join(os.getcwd(), "src/components/layout/split-layout.tsx")}
    tool_call("tool_call", "read-" + n, "view_file", read, "in_progress", tool_kind="read", title="split-layout.tsx")
    tool_call("tool_call_update", "read-" + n, "view_file", read, "completed", tool_kind="read", title="split-layout.tsx",
              rawOutput={"output": "export function SplitLayout() {}"})
    reply = "${reply}"
    for i in range(0, len(reply), 40):
        update("agent_message_chunk", content={"type": "text", "text": reply[i:i + 40]})
`;
  return source.slice(0, start) + body + source.slice(end);
}

async function launch({ auth }) {
  await stop();
  const log = openSync(join(demoDir, 'agentd.log'), 'a');
  const child = spawn(bin, ['serve', '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir, '--workspace-root', workspaceRoot], {
    cwd: demoDir,
    detached: true,
    stdio: ['ignore', log, log],
    env: {
      ...process.env,
      TODEX_AUTO_UPDATE: '0',
      TODEX_AGENTD_ANTIGRAVITY_BIN: agent,
      ...(auth ? {} : { TODEX_AGENTD_ENABLE_AUTH: 'false' }),
    },
  });
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(`${api}/version`).then((r) => r.ok, () => false)) return;
    if (!running()) break;
    await sleep(100);
  }
  fail(`todex-agentd did not start; see ${join(demoDir, 'agentd.log')}`);
}

function request(method, path, body) {
  return fetch(`${api}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function call(method, path, body) {
  const response = await request(method, path, body);
  const text = await response.text();
  if (!response.ok) fail(`${method} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

/**
 * Sends a prompt once the conversation takes it: the status reads idle a
 * moment before a turn starts and before an ended one lets go, when the
 * backend answers 409.
 */
async function prompt(id, text) {
  for (let i = 0; i < 100; i += 1) {
    const response = await request('POST', `/conversations/${id}/prompt`, { text });
    if (response.ok) return;
    if (response.status !== 409) fail(`Prompting ${id}: ${response.status} ${await response.text()}`);
    await sleep(100);
  }
  fail(`Conversation ${id} stayed busy.`);
}

async function waitIdle(id, text) {
  // HANG keeps running and PERMISSION waits on its card: both stay as they are.
  if (text === 'HANG' || text === 'PERMISSION') return sleep(1500);
  for (let i = 0; i < 100; i += 1) {
    const conversation = await call('GET', `/conversations/${id}`);
    if (conversation.status !== 'running') return;
    await sleep(200);
  }
  fail(`Conversation ${id} is still running.`);
}

async function seed() {
  const recipients = JSON.parse(readFileSync(join(dataDir, 'history', 'recipients.json'), 'utf8'));
  if (!recipients.recipients?.some((recipient) => !recipient.revokedAt)) {
    fail('No paired device has registered its history key yet: pair the app first (start, then approve).');
  }
  await launch({ auth: false });
  const now = Date.now();
  const paths = Object.fromEntries(WORKSPACES.map((w) => [w.name, realpathSync(join(workspaceRoot, w.name))]));
  await call('PUT', '/workspaces', {
    workspaces: WORKSPACES.map((w, index) => ({
      id: `ws_demo_${w.name.replace(/-/g, '_')}`,
      name: w.name,
      path: paths[w.name],
      sessionId: '',
      tenantId: 'local',
      model: '',
      approvalPolicy: 'on-request',
      sandboxMode: 'workspace-write',
      createdAt: now,
      updatedAt: now,
      sortOrder: index,
      ...(w.groupId ? { groupId: w.groupId, groupName: w.groupName } : {}),
      ...(w.tags ? { tags: w.tags } : {}),
    })),
  });
  for (const conversation of CONVERSATIONS) {
    const created = await call('POST', '/conversations', {
      provider: 'antigravity',
      title: conversation.title,
      ...(conversation.workspace ? { workspace: paths[conversation.workspace] } : { scratchWorkspace: true }),
    });
    for (const text of conversation.prompts) {
      await prompt(created.id, text);
      await waitIdle(created.id, text);
    }
    console.log(`${conversation.title}: ${conversation.prompts.length} turn(s)`);
  }
  await launch({ auth: true });
}

function approve() {
  const list = spawnSync(bin, ['pair', 'list', '--data-dir', dataDir, '--format', 'json'], { encoding: 'utf8' });
  if (list.status !== 0) fail(list.stderr || 'pair list failed');
  const requests = JSON.parse(list.stdout);
  if (requests.length === 0) console.log('No pairing request is waiting: request verification in the app first.');
  for (const request of requests) {
    const id = request.requestId ?? request.id;
    const result = spawnSync(bin, ['pair', 'approve', id, '--yes', '--data-dir', dataDir], { encoding: 'utf8', stdio: 'inherit' });
    if (result.status !== 0) fail(`Approving ${id} failed.`);
  }
}

const command = process.argv[2];
if (command === 'start') {
  prepare();
  await launch({ auth: true });
  console.log(`Demo backend at http://127.0.0.1:${port} (data in ${demoDir}). Add it in the app, then run \`approve\`.`);
} else if (command === 'approve') {
  approve();
} else if (command === 'seed') {
  await seed();
} else if (command === 'stop') {
  await stop();
} else {
  fail('Usage: node scripts/demo-backend.mjs start | approve | seed | stop');
}
