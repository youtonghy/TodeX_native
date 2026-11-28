/**
 * Work a screen can show without: run one job per task, oldest first, so the
 * frame that mounted a screen paints, and touches get handled, between jobs
 * (a reply's large code blocks colour one at a time after the chat appears).
 */
type Job = { run: () => void };

const jobs = new Set<Job>();
let scheduled = false;

function next(): void {
  scheduled = false;
  const [job] = jobs;
  if (!job) return;
  jobs.delete(job);
  if (jobs.size) schedule();
  job.run();
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  setTimeout(next, 0);
}

/** Queues `run`; the returned function withdraws it if it has not run yet. */
export function runLater(run: () => void): () => void {
  const job: Job = { run };
  jobs.add(job);
  schedule();
  return () => { jobs.delete(job); };
}
