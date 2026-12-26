// @layer unit. The wait queue (R11): serve order, the jobs ahead (R17), eviction (R14) and removal (R29).
import type { Family, Priority } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createQueue, rankOf, type QueueJob } from './queue.ts';

type TestJob = QueueJob & { readonly name: string; readonly admittedAt: number };

/** The job's name starts with its priority: `click-3`, `agent-2`, `background-1`. */
const priorityOf = (name: string): Priority => {
  if (name.startsWith('click')) {
    return 'click';
  }
  return name.startsWith('agent') ? 'agent' : 'background';
};

const job = (
  name: string,
  seq: number,
  extra: { readonly family?: Family; readonly admittedAt?: number } = {},
): TestJob => {
  const priority = priorityOf(name);
  const admittedAt = extra.admittedAt ?? 0;
  return {
    name,
    rank: rankOf(priority),
    seq,
    family: extra.family ?? 'search',
    deadline: priority === 'background' ? null : admittedAt + 30_000,
    signal: new AbortController().signal,
    admittedAt,
  };
};

const names = (jobs: readonly TestJob[]): readonly string[] => jobs.map((j) => j.name);

describe('queue', () => {
  it('a click arriving second is granted before an earlier background job on a full family and agent and background jobs at one timestamp are granted in arrival order', () => {
    const queue = createQueue<TestJob>();
    queue.push(job('background-1', 1, { admittedAt: 500 }));
    queue.push(job('click-2', 2, { admittedAt: 900 }));

    // The family is full and one slot frees: the pump grants the first job in serve order.
    expect(queue.serveOrder()[0]?.name).toBe('click-2');

    const sameTime = createQueue<TestJob>();
    sameTime.push(job('agent-1', 1, { admittedAt: 1000 }));
    sameTime.push(job('background-2', 2, { admittedAt: 1000 }));
    sameTime.push(job('agent-3', 3, { admittedAt: 1000 }));
    sameTime.push(job('background-4', 4, { admittedAt: 1000 }));

    expect(names(sameTime.serveOrder())).toEqual([
      'agent-1',
      'background-2',
      'agent-3',
      'background-4',
    ]);
  });

  it('orders by seq, never by timestamp, with every click first', () => {
    const queue = createQueue<TestJob>();
    queue.push(job('background-1', 1, { admittedAt: 2000 }));
    queue.push(job('agent-2', 2, { admittedAt: 1000 }));
    queue.push(job('click-3', 3));
    queue.push(job('click-4', 4));

    expect(names(queue.serveOrder())).toEqual(['click-3', 'click-4', 'background-1', 'agent-2']);
  });

  it('counts ahead only the jobs of the same family served before the job', () => {
    const queue = createQueue<TestJob>();
    const background = job('background-1', 1);
    const agent = job('agent-2', 2);
    const click = job('click-3', 3);
    const otherFamily = job('click-4', 4, { family: 'fetch' });
    const lateClick = job('click-5', 5);
    for (const queued of [background, agent, click, otherFamily, lateClick]) {
      queue.push(queued);
    }

    expect(names(queue.ahead(click))).toEqual([]);
    expect(names(queue.ahead(lateClick))).toEqual(['click-3']);
    expect(names(queue.ahead(agent))).toEqual(['click-3', 'click-5', 'background-1']);
    // A job not queued yet (admission) counts the same way.
    expect(names(queue.ahead(job('click-6', 6)))).toEqual(['click-3', 'click-5']);
  });

  it('evicts the matching jobs in serve order and keeps the rest', () => {
    const queue = createQueue<TestJob>();
    queue.push(job('background-1', 1));
    queue.push(job('click-2', 2));
    queue.push(job('background-3', 3, { family: 'fetch' }));
    queue.push(job('agent-4', 4));

    const evicted = queue.evictWhere((j) => j.family === 'search' && j.rank === 1);

    expect(names(evicted)).toEqual(['background-1', 'agent-4']);
    expect(names(queue.serveOrder())).toEqual(['click-2', 'background-3']);
    expect(queue.size()).toBe(2);
  });

  it('removes a queued job once and reports a job it does not hold', () => {
    const queue = createQueue<TestJob>();
    const click = job('click-1', 1);
    queue.push(click);
    queue.push(job('agent-2', 2));

    expect(queue.remove(click)).toBe(true);
    expect(queue.remove(click)).toBe(false);
    expect(names(queue.serveOrder())).toEqual(['agent-2']);
  });

  it('hands out a copy of the serve order', () => {
    const queue = createQueue<TestJob>();
    const click = job('click-1', 1);
    queue.push(click);
    const order = queue.serveOrder();
    queue.remove(click);

    expect(names(order)).toEqual(['click-1']);
    expect(queue.size()).toBe(0);
  });

  it('ranks click 0 and agent and background 1', () => {
    expect([rankOf('click'), rankOf('agent'), rankOf('background')]).toEqual([0, 1, 1]);
  });
});
