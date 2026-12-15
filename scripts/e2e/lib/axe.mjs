import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

const REPLY_TIMEOUT_MS = 45_000;

/** One argument of an `axe serve` line, quoted as a shell would need it. */
const quoted = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

/**
 * A running `axe serve`: one process per simulator that answers each command
 * line with one JSON line, in order, which saves the start-up every separate
 * `axe` call pays.
 */
export class AxeServer {
  constructor(udid) {
    this.udid = udid;
    this.child = null;
    this.waiting = [];
    this.tail = Promise.resolve();
  }

  async start() {
    const child = spawn('axe', ['serve', '--udid', this.udid], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    const failAll = (error) => {
      if (this.child === child) this.child = null;
      for (const waiter of this.waiting.splice(0)) waiter.reject(error);
    };
    child.on('error', (error) => failAll(new Error(`axe did not start: ${error.message}`)));
    child.on('exit', (code) => failAll(new Error(`axe serve exited (${code})`)));
    // A write to an axe that just exited: the exit handler reports it.
    child.stdin.on('error', () => undefined);
    createInterface({ input: child.stdout }).on('line', (line) => this.waiting.shift()?.resolve(line));
    const ready = JSON.parse(await this.reply());
    if (!ready.data?.result?.ready) throw new Error(`axe serve is not ready: ${JSON.stringify(ready)}`);
  }

  reply() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // Later replies would be taken for this one's: the process is of no more use.
        this.child?.kill();
        reject(new Error(`axe did not answer within ${REPLY_TIMEOUT_MS / 1000} s`));
      }, REPLY_TIMEOUT_MS);
      const settle = (done) => (value) => { clearTimeout(timer); done(value); };
      this.waiting.push({ resolve: settle(resolve), reject: settle(reject) });
    });
  }

  /** Runs one command and returns its result. */
  send(command, ...args) {
    const line = [command, ...args.map(quoted)].join(' ');
    const next = this.tail.then(async () => {
      if (!this.child) await this.start();
      const reply = this.reply();
      this.child.stdin.write(`${line}\n`);
      const answer = JSON.parse(await reply);
      if (answer.didError) throw new Error(`axe ${line}: ${answer.error?.message ?? 'failed'}`);
      return answer.data?.result;
    });
    this.tail = next.catch(() => undefined);
    return next;
  }

  async stop() {
    const { child } = this;
    if (!child) return;
    const exited = once(child, 'exit');
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    await exited;
    clearTimeout(timer);
  }
}
