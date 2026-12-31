import type { Job } from './worker.ts';

interface Task { id: number; job: Job; transfer: Transferable[]; done: (r: unknown) => void; fail: (e: Error) => void }

/** A few workers sharing one queue, so loading uses spare cores and the menu stays smooth. */
class Pool {
  private readonly idle: Worker[] = [];
  private readonly queue: Task[] = [];
  private readonly running = new Map<Worker, Task>();
  private made = 0;
  private nextId = 0;
  readonly size = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));

  run<T>(job: Job, transfer: Transferable[] = []): Promise<T> {
    return new Promise<T>((done, fail) => {
      this.queue.push({ id: ++this.nextId, job, transfer, done: done as (r: unknown) => void, fail });
      this.pump();
    });
  }

  private pump(): void {
    while (this.queue.length) {
      const w = this.idle.pop() ?? (this.made < this.size ? this.make() : null);
      if (!w) return;
      const t = this.queue.shift()!;
      this.running.set(w, t);
      w.postMessage({ id: t.id, job: t.job }, t.transfer);
    }
  }

  private make(): Worker {
    this.made++;
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; result: unknown }>) => {
      const t = this.running.get(w);
      this.running.delete(w);
      this.idle.push(w);
      t?.done(e.data.result);
      this.pump();
    };
    w.onerror = (e) => {
      const t = this.running.get(w);
      this.running.delete(w);
      this.made--;
      w.terminate();
      t?.fail(new Error(e.message || 'A loading task failed'));
      this.pump();
    };
    return w;
  }
}

export const pool = new Pool();
