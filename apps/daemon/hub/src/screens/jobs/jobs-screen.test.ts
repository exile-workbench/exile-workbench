// @layer unit. S15a AC24, AC25, AC27, AC28 (the screen part), R3, R23, R24, R27: the Jobs screen over a fake HUB_DEPS that routes and records every request.
// @vitest-environment happy-dom
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  conflict,
  fakeDeps,
  flush,
  mountWith,
  READ_AT,
  rowOf,
  runPage,
  settingsWith,
  worker,
  type Fake,
} from './jobs-screen.testing.ts';

const press = async (wrapper: VueWrapper, name: string, label: string): Promise<void> => {
  const button = rowOf(wrapper, name)
    .findAll('button')
    .find((b) => b.text().includes(label));
  if (button === undefined) {
    throw new Error(`no ${label} on ${name}`);
  }
  await button.trigger('click');
  await flush();
};

const paths = (deps: Fake, method: string, part: string): string[] =>
  deps.calls.filter((c) => c.method === method && c.path.includes(part)).map((c) => c.path);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(READ_AT);
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('Jobs screen', () => {
  it('a 409 standing-down shows Run anyway that sends force true once, a 409 game-running shows none, and a 202 re-reads /jobs at once', async () => {
    const deps = fakeDeps();
    const replies = [conflict('job.standing-down'), conflict('job.game-running')];
    deps.routes.push((call) => (call.path.endsWith('/run') ? replies.shift() : undefined));
    const wrapper = await mountWith(deps);

    await press(wrapper, 'ninja-poe2', 'Run now');
    expect(deps.calls.filter((c) => c.path.endsWith('/run')).map((c) => c.body)).toEqual([{}]);
    expect(wrapper.get('[role="alert"]').text()).toBe('paused after 3 failures');
    const anyway = wrapper.findAll('button').find((b) => b.text() === 'Run anyway');
    expect(anyway).toBeDefined();
    await anyway?.trigger('click');
    await flush();
    expect(deps.calls.filter((c) => c.path.endsWith('/run')).map((c) => c.body)).toEqual([
      {},
      { force: true },
    ]);
    expect(wrapper.get('[role="alert"]').text()).toBe('waits until the game is closed');
    expect(wrapper.findAll('button').some((b) => b.text() === 'Run anyway')).toBe(false);

    const before = paths(deps, 'GET', '/jobs').filter((p) => p === '/jobs').length;
    await press(wrapper, 'ninja-poe2', 'Run now');
    expect(paths(deps, 'GET', '/jobs').filter((p) => p === '/jobs')).toHaveLength(before + 1);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);

    deps.routes.push((call) =>
      call.path.endsWith('/stop') ? conflict('job.not-running') : undefined,
    );
    await press(wrapper, 'backup', 'Stop');
    expect(deps.calls.at(-1)).toEqual({
      method: 'POST',
      path: '/jobs/backup/stop',
      body: undefined,
    });
    expect(wrapper.get('[role="alert"]').text()).toBe('no run to stop');
  });

  it('a child row Older asks before the oldest id and hides after a page of 7, and an in-process row asks no runs', async () => {
    const deps = fakeDeps();
    deps.routes.push((call) => {
      if (call.path === '/jobs/backup/runs?limit=20') {
        return { status: 200, body: { ok: true, runs: runPage(20, 40) } };
      }
      return call.path === '/jobs/backup/runs?limit=20&before=21'
        ? { status: 200, body: { ok: true, runs: runPage(7, 20) } }
        : undefined;
    });
    const wrapper = await mountWith(deps);

    await press(wrapper, 'ninja-poe2', 'poe.ninja prices, PoE2');
    expect(paths(deps, 'GET', '/runs')).toEqual([]);
    expect(wrapper.text()).toContain(
      'This job runs inside the daemon and keeps no list of its runs.',
    );

    await press(wrapper, 'backup', 'Store backup');
    expect(rowOf(wrapper, 'backup').get('button').attributes('aria-expanded')).toBe('true');
    expect(paths(deps, 'GET', '/runs')).toEqual(['/jobs/backup/runs?limit=20']);
    const older = wrapper.findAll('button').find((b) => b.text() === 'Older');
    await older?.trigger('click');
    await flush();
    expect(paths(deps, 'GET', '/runs')).toEqual([
      '/jobs/backup/runs?limit=20',
      '/jobs/backup/runs?limit=20&before=21',
    ]);
    expect(wrapper.findAll('button').some((b) => b.text() === 'Older')).toBe(false);
    expect(wrapper.findAll('table[aria-label="runs"] tbody tr')).toHaveLength(27);
  });

  it('asks only /jobs, its three sub-routes, GET /settings and PUT /settings/ninja', async () => {
    const deps = fakeDeps();
    const wrapper = await mountWith(deps);
    await press(wrapper, 'ninja-poe2', 'Run now');
    await press(wrapper, 'backup', 'Stop');
    await press(wrapper, 'backup', 'Store backup');
    await rowOf(wrapper, 'ninja-poe2').get('[role="switch"]').trigger('click');
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    deps.resync();
    await flush();

    const allowed = [
      /^GET \/jobs$/,
      /^POST \/jobs\/[^/]+\/run$/,
      /^POST \/jobs\/[^/]+\/stop$/,
      /^GET \/jobs\/[^/]+\/runs\?limit=20(&before=\d+)?$/,
      /^GET \/settings$/,
      /^PUT \/settings\/ninja$/,
    ];
    const seen = deps.calls.map((c) => `${c.method} ${c.path}`);
    expect(seen.filter((s) => !allowed.some((a) => a.test(s)))).toEqual([]);
    expect(new Set(seen)).toEqual(
      new Set([
        'GET /jobs',
        'GET /settings',
        'POST /jobs/ninja-poe2/run',
        'POST /jobs/backup/stop',
        'GET /jobs/backup/runs?limit=20',
        'PUT /settings/ninja',
      ]),
    );
  });
});

describe('Jobs screen runs that cannot be read', () => {
  it('say so in the opened row and never Loading, and Retry brings them', async () => {
    const deps = fakeDeps();
    const broken = { on: true };
    deps.routes.push((call) => {
      if (!call.path.includes('/runs?')) {
        return undefined;
      }
      return broken.on
        ? { status: 500, body: { code: 'internal_error', message: 'the store is locked' } }
        : { status: 200, body: { ok: true, runs: runPage(1, 3) } };
    });
    const wrapper = await mountWith(deps);
    await press(wrapper, 'backup', 'Store backup');
    await vi.advanceTimersByTimeAsync(400);
    expect(wrapper.text()).not.toContain('Loading');
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1);
    expect(wrapper.get('[role="alert"]').text()).toContain('the store is locked');
    broken.on = false;
    await wrapper.get('[role="alert"] button').trigger('click');
    await flush();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.findAll('table[aria-label="runs"] tbody tr')).toHaveLength(1);
  });
});

describe('Jobs screen in plain words', () => {
  it('a row reads its name in words with the id on the hover, and no row or opened row says in-process, child, yielded, degraded or tick', async () => {
    const deps = fakeDeps();
    const worn = worker({ lastOutcome: 'yielded', lastTick: READ_AT - 1000, degraded: true });
    const child = worker({ name: 'backup', game: 'poe2', kind: 'child' });
    const [run] = runPage(1, 3);
    deps.routes.push((call) =>
      call.path === '/jobs'
        ? {
            status: 200,
            body: {
              ok: true,
              jobs: [
                { status: worn, owner: 'ninja', last: null },
                { status: child, owner: 'backup', last: run },
              ],
            },
          }
        : undefined,
    );
    const wrapper = await mountWith(deps);
    const name = rowOf(wrapper, 'backup').get('button');
    expect(name.text()).toBe('Store backup, PoE2');
    expect(name.attributes('title')).toBe('backup');
    expect(name.classes()).toContain('whitespace-nowrap');
    const closed = wrapper.text();
    await press(wrapper, 'ninja-poe2', 'poe.ninja prices, PoE2');
    const opened = wrapper.text();
    await press(wrapper, 'backup', 'Store backup, PoE2');
    expect(wrapper.text()).toContain('no output');
    expect(`${closed} ${opened} ${wrapper.text()}`).not.toMatch(
      /in-process|child|yielded|degraded|tick/u,
    );
  });

  it('Run now is a quiet button, and Stop run is another kind of button than it', async () => {
    const wrapper = await mountWith(fakeDeps());
    const [run, stop] = ['Run now', 'Stop run'].map((label) =>
      rowOf(wrapper, 'backup')
        .findAll('button')
        .find((b) => b.text() === label),
    );
    expect(run?.classes()).not.toContain('bg-ew-accent');
    expect(stop?.classes()).not.toContain('bg-ew-accent');
    expect(stop?.classes()).not.toEqual(run?.classes());
  });

  it('each job row is one Tab stop', async () => {
    const wrapper = await mountWith(fakeDeps());
    const stops = wrapper
      .findAll('tr.ew-stops')
      .map((row) => row.findAll<HTMLElement>('button').filter((b) => b.element.tabIndex === 0));
    expect(stops.map((s) => s.length)).toEqual([1, 1, 1]);
  });
});

describe('Jobs screen switches', () => {
  it('reads /settings at mount, on resync, on a settings.changed frame once and after a written switch, and a bank row shows a dash', async () => {
    const deps = fakeDeps();
    const answers = [settingsWith({ enabled: true }), settingsWith({ enabled: false })];
    deps.routes.push((call) =>
      call.path === '/settings' && answers.length > 0
        ? { status: 200, body: answers.length > 1 ? answers.shift() : answers[0] }
        : undefined,
    );
    const wrapper = await mountWith(deps);
    const settingsReads = (): number => deps.calls.filter((c) => c.path === '/settings').length;
    expect(settingsReads()).toBe(1);

    expect(rowOf(wrapper, 'ninja-poe2').get('[role="switch"]').attributes('aria-checked')).toBe(
      'true',
    );
    expect(rowOf(wrapper, 'bank-background').find('[role="switch"]').exists()).toBe(false);
    expect(rowOf(wrapper, 'bank-background').text()).toContain('—');

    await rowOf(wrapper, 'ninja-poe2').get('[role="switch"]').trigger('click');
    await flush();
    expect(deps.calls.filter((c) => c.method === 'PUT')).toEqual([
      { method: 'PUT', path: '/settings/ninja', body: { enabled: false } },
    ]);
    expect(settingsReads()).toBe(2);
    expect(rowOf(wrapper, 'ninja-poe2').text()).toContain('applies after the daemon restarts');

    deps.frame('settings.changed');
    await flush();
    expect(settingsReads()).toBe(3);
    deps.resync();
    await flush();
    expect(settingsReads()).toBe(4);
    await vi.advanceTimersByTimeAsync(5000);
    expect(settingsReads()).toBe(4);
  });
});

describe('Jobs screen refusals with no known reason', () => {
  it.each([
    {
      name: 'a 409 with no details',
      status: 409,
      body: { code: 'conflict', message: 'the runner is busy' },
      said: 'the runner is busy',
    },
    {
      name: 'a 404',
      status: 404,
      body: { code: 'not_found', message: 'no job of that name' },
      said: 'no job of that name',
    },
    {
      name: 'an unknown reason',
      status: 409,
      body: { code: 'conflict', message: 'the job refused', details: { reason: 'job.new-one' } },
      said: 'the job refused',
    },
    { name: 'no words at all', status: 409, body: null, said: 'The run was refused' },
  ])('$name says what the daemon said, never an id', async ({ status, body, said }) => {
    const deps = fakeDeps();
    deps.routes.push((call) => (call.path.endsWith('/run') ? { status, body } : undefined));
    const wrapper = await mountWith(deps);
    await press(wrapper, 'ninja-poe2', 'Run now');
    expect(wrapper.get('[role="alert"]').text()).toBe(said);
    wrapper.unmount();
  });
});

describe('an opened row while the list refreshes', () => {
  it('stays open with every page it holds, and a run that ended since joins them', async () => {
    const deps = fakeDeps();
    const newest = { id: 40 };
    deps.routes.push((call) => {
      if (call.path === '/jobs') {
        const status = worker({ name: 'backup', game: null, kind: 'child' });
        const jobs = [{ status, owner: 'backup', last: runPage(1, newest.id)[0] ?? null }];
        return { status: 200, body: { ok: true, jobs } };
      }
      if (call.path === '/jobs/backup/runs?limit=20') {
        return { status: 200, body: { ok: true, runs: runPage(20, newest.id) } };
      }
      return call.path === '/jobs/backup/runs?limit=20&before=21'
        ? { status: 200, body: { ok: true, runs: runPage(7, 20) } }
        : undefined;
    });
    const wrapper = await mountWith(deps);
    await press(wrapper, 'backup', 'Store backup');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Older')
      ?.trigger('click');
    await flush();
    const held = () => wrapper.findAll('table[aria-label="runs"] tbody tr');
    expect(held()).toHaveLength(27);
    await vi.advanceTimersByTimeAsync(5000);
    expect(held()).toHaveLength(27);
    expect(paths(deps, 'GET', '/runs')).toHaveLength(2);
    newest.id = 41;
    await vi.advanceTimersByTimeAsync(5000);
    expect(held()).toHaveLength(28);
    expect(wrapper.findAll('button').some((b) => b.text() === 'Older')).toBe(false);
    wrapper.unmount();
  });
});

describe('a button whose write or read is under way', () => {
  it.each([
    { label: 'Run now', of: 'ninja-poe2', sent: '/run' },
    { label: 'Stop run', of: 'backup', sent: '/stop' },
  ])('$label keeps the focus and takes no second press', async ({ label, of, sent }) => {
    const deps = fakeDeps();
    const answered = Promise.withResolvers<undefined>();
    deps.waits.push(async (call) => (call.path.endsWith(sent) ? answered.promise : undefined));
    const wrapper = await mountWith(deps);
    const button = rowOf(wrapper, of)
      .findAll<HTMLButtonElement>('button')
      .find((b) => b.text() === label);
    button?.element.focus();
    await button?.trigger('click');
    await flush();
    expect(button?.attributes('aria-disabled')).toBe('true');
    expect(button?.element.disabled).toBe(false);
    expect(document.activeElement).toBe(button?.element);
    await button?.trigger('click');
    expect(paths(deps, 'POST', sent)).toHaveLength(1);
    answered.resolve(undefined);
    await flush();
    expect(button?.attributes('aria-disabled')).toBeUndefined();
    expect(document.activeElement).toBe(button?.element);
    wrapper.unmount();
  });

  it('Retry keeps the focus while it retries and asks once', async () => {
    const deps = fakeDeps();
    const body = { code: 'internal_error', message: 'the store is closed' };
    deps.routes.push((call) => (call.path === '/jobs' ? { status: 500, body } : undefined));
    const wrapper = await mountWith(deps);
    const answered = Promise.withResolvers<undefined>();
    deps.waits.push(async () => answered.promise);
    const retry = wrapper.get<HTMLButtonElement>('[role="alert"] button');
    retry.element.focus();
    await retry.trigger('click');
    expect(retry.text()).toBe('Retrying');
    expect(retry.element.disabled).toBe(false);
    expect(retry.attributes('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(retry.element);
    await retry.trigger('click');
    expect(paths(deps, 'GET', '/jobs')).toHaveLength(2);
    answered.resolve(undefined);
    await flush();
    expect(retry.text()).toBe('Retry');
    expect(document.activeElement).toBe(retry.element);
    wrapper.unmount();
  });
});
