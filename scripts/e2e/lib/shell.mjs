import { execFile } from 'node:child_process';

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Runs a command and resolves its stdout; a failure carries what the command printed. */
export function run(command, args, { timeout = 60_000, env, cwd } = {}) {
  return new Promise((done, reject) => {
    execFile(command, args, { timeout, env, cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) {
        done(stdout);
        return;
      }
      const reason = error.killed ? `timed out after ${timeout} ms` : (stderr || stdout || error.message).trim();
      reject(new Error(`${command} ${args.join(' ')}: ${reason}`));
    });
  });
}

/** Polls `probe` until it returns something truthy; `describe` says what was awaited when it never does. */
export async function poll(probe, { timeout = 10_000, interval = 250, describe }) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`Timed out after ${timeout / 1000} s waiting for ${typeof describe === 'function' ? describe() : describe}`);
    await sleep(interval);
  }
}
