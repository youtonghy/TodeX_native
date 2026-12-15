import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './shell.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'demo-backend.mjs');

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

/**
 * A throwaway backend for one device: `scripts/demo-backend.mjs` with its own
 * port, data and home directory. The home is empty and PATH holds only the
 * system's tools, so it finds no agent CLI, account, SSH host or setting of
 * this Mac: the fixture agent is the only one it offers.
 */
export class DemoBackend {
  static async start(dir) {
    const backend = new DemoBackend(dir, await freePort());
    // One a `--keep` run left: its pid file is in the directory.
    if (existsSync(join(dir, 'agentd.pid'))) await backend.run('stop');
    await rm(dir, { recursive: true, force: true });
    await mkdir(join(dir, 'home'), { recursive: true });
    await backend.run('start');
    return backend;
  }

  constructor(dir, port) {
    this.dir = dir;
    this.url = `http://127.0.0.1:${port}`;
    this.env = {
      HOME: join(dir, 'home'),
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LANG: 'en_US.UTF-8',
      TMPDIR: process.env.TMPDIR ?? '/tmp',
      TODEX_DEMO_DIR: dir,
      TODEX_DEMO_PORT: String(port),
      ...(process.env.TODEX_BACKEND_DIR ? { TODEX_BACKEND_DIR: process.env.TODEX_BACKEND_DIR } : {}),
    };
    this.log = join(dir, 'agentd.log');
  }

  run(command) {
    return run(process.execPath, [SCRIPT, command], { env: this.env, timeout: 120_000 });
  }

  /** Approves the pairing requests waiting now. */
  approve() { return this.run('approve'); }

  /** Adds the demo workspaces and conversations; restarts the backend, so a connected app reconnects. */
  seed() { return this.run('seed'); }

  stop() { return this.run('stop'); }

  restart() { return this.run('start'); }
}
