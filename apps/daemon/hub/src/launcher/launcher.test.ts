// @layer module. S16 AC20 to AC24 (component, D-S16-X8: the SFC and kit imports alone pass the unit ceiling): the Configure page over a fake HUB_DEPS (HS9): Save and its chips and banner, the league field, the own-account chip, the re-reads and Open Hub.
// @vitest-environment happy-dom
import type { BusFrame, SettingsSection } from '@exile-workbench/contracts';
import { NO_CONTACT_ERROR } from '@exile-workbench/contracts/status';
import { Select } from '@exile-workbench/ui/components/select';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import type { z } from 'zod';
import type { HubInit, HubRead } from '../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../shell/deps.ts';
import { fmtClock } from '../shell/time.ts';
import { statusOf } from '../hub-daemon.testing.ts';
import LauncherApp from './LauncherApp.vue';
import LeagueField from './LeagueField.vue';
import SectionForm from './SectionForm.vue';

type Call = { readonly path: string; readonly init: HubInit | undefined };
type Answer = (call: Call) => HubRead<unknown>;

type Fake = HubDeps & {
  readonly calls: Call[];
  readonly frame: (kind: string) => void;
  readonly resync: () => void;
};

const fakeDeps = (answer: Answer): Fake => {
  const calls: Call[] = [];
  const handlers = new Map<string, (frame: BusFrame) => void>();
  const resyncs: (() => void)[] = [];
  return {
    calls,
    read: async <T>(path: string, schema: z.ZodType<T>, init?: HubInit): Promise<HubRead<T>> => {
      const call = { path, init };
      calls.push(call);
      const raw = answer(call);
      if (raw.kind !== 'ok') {
        return Promise.resolve(raw);
      }
      const parsed = schema.safeParse(raw.value);
      return Promise.resolve(
        parsed.success
          ? { kind: 'ok', status: raw.status, value: parsed.data }
          : { kind: 'unparsed', detail: parsed.error.message },
      );
    },
    fetch: async () => Promise.resolve({ kind: 'down', cause: 'unused' }),
    on: (kind, handler) => {
      handlers.set(kind, handler);
      return () => handlers.delete(kind);
    },
    onResync: (read) => {
      resyncs.push(read);
      return () => undefined;
    },
    frame: (kind) => {
      handlers.get(kind)?.({ type: 'event', seq: 2, at: 0, kind, data: { section: 'price' } });
    },
    resync: () => {
      for (const read of resyncs) {
        read();
      }
    },
  };
};

/** 14:07 on 01.11.2026, local time: the fake wall clock the page is handed. */
const NOW_MS = new Date(2026, 10, 1, 14, 7).getTime();

// The fake reads resolve in microtasks: a few ticks settle them with no real timer (unit layer).
const settle = async (): Promise<void> => {
  for (let tick = 0; tick < 12; tick += 1) {
    await nextTick();
  }
};

const ok = (value: unknown): HubRead<unknown> => ({ kind: 'ok', status: 200, value });

const daemonSection = (): SettingsSection => ({
  name: 'daemon',
  schema: {
    type: 'object',
    properties: {
      port: { type: 'integer', minimum: 1024, maximum: 65535 },
      keepRunning: { type: 'boolean' },
    },
  },
  value: { port: 17860 },
  restartNeeded: true,
});

const tradeSection = (value: unknown): SettingsSection => ({
  name: 'trade',
  schema: {
    type: 'object',
    properties: {
      contact: { type: 'string' },
      ownAccounts: { type: 'array', items: { type: 'string' } },
    },
  },
  value,
  restartNeeded: true,
});

const mountForm = (section: SettingsSection, deps: Fake): VueWrapper =>
  mount(SectionForm, {
    props: { section, leagues: null, nowMs: () => NOW_MS },
    global: { provide: { [HUB_DEPS]: deps } },
  });

const saveButton = (wrapper: VueWrapper) => {
  const button = wrapper.findAll('button').find((b) => b.text() === 'Save');
  if (button === undefined) {
    throw new Error('no Save button');
  }
  return button;
};

// Vue's devtools hook arms a timer at the first createApp: fake timers keep the unit layer off the real one.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('section form', () => {
  it('Save is disabled unchanged, a valid change sends one PUT with the built body, a 200 with restartNeeded shows saved HH:MM and applies after the daemon restarts, a 400 shows port with its issue and keeps the edit', async () => {
    const answers: HubRead<unknown>[] = [ok({ ok: true, restartNeeded: true })];
    const deps = fakeDeps(
      () =>
        answers.shift() ?? {
          kind: 'refused',
          status: 400,
          error: {
            code: 'bad_request',
            message: 'the body does not match the settings section',
            details: { path: 'port', issue: 'Too small: expected number to be >=1024' },
          },
        },
    );
    const wrapper = mountForm(daemonSection(), deps);
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined();

    await wrapper.get('input[aria-label="Daemon port"]').setValue('17900');
    expect(saveButton(wrapper).attributes('disabled')).toBeUndefined();
    await saveButton(wrapper).trigger('click');
    await settle();
    expect(deps.calls).toEqual([
      { path: '/settings/daemon', init: { method: 'PUT', body: { port: 17900 } } },
    ]);
    expect(wrapper.text()).toContain(`saved ${fmtClock(NOW_MS)}`);
    expect(wrapper.text()).toContain('applies after the daemon restarts');

    // Out of bounds: Save stays disabled until the edit passes.
    await wrapper.get('input[aria-label="Daemon port"]').setValue('80');
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('at least 1024');

    // A bound the page does not know: the daemon's 400 lands in the banner, the edit stays.
    await wrapper.get('input[aria-label="Daemon port"]').setValue('2000');
    await saveButton(wrapper).trigger('click');
    await settle();
    expect(deps.calls).toHaveLength(2);
    expect(wrapper.text()).toContain('port: Too small: expected number to be >=1024');
    expect(wrapper.get<HTMLInputElement>('input[aria-label="Daemon port"]').element.value).toBe(
      '2000',
    );
  });
});

describe('league field', () => {
  it("lists the leagues in GGG's order plus the stored Standard2, and falls back to an input when the list fails", () => {
    const listed = mount(LeagueField, {
      props: {
        leagues: ['Forbidden Rites', 'HC Forbidden Rites'],
        modelValue: 'Standard2',
        label: 'PoE2 league',
      },
    });
    const options: unknown = listed.getComponent(Select).props('options');
    expect(options).toEqual([
      { value: 'Forbidden Rites', label: 'Forbidden Rites' },
      { value: 'HC Forbidden Rites', label: 'HC Forbidden Rites' },
      { value: 'Standard2', label: 'Standard2' },
    ]);

    const failed = mount(LeagueField, {
      props: { leagues: null, modelValue: 'Standard2', label: 'PoE2 league' },
    });
    expect(failed.findComponent(Select).exists()).toBe(false);
    expect(failed.get<HTMLInputElement>('input').element.value).toBe('Standard2');
  });
});

describe('trade panel', () => {
  it('an empty ownAccounts shows the R20 chip and hint, one name neither', () => {
    const chip = 'no own account: your listings count in bands, shop-watch sends nothing';
    const hint = 'The overlay reads it from GGG at its start, a name typed here wins';
    const empty = mountForm(
      tradeSection({ contact: 'me@example.com' }),
      fakeDeps(() => ok({})),
    );
    expect(empty.text()).toContain(chip);
    expect(empty.text()).toContain(hint);
    const named = mountForm(
      tradeSection({ ownAccounts: ['Me#1234'] }),
      fakeDeps(() => ok({})),
    );
    expect(named.text()).not.toContain(chip);
    expect(named.text()).not.toContain(hint);
  });
});

describe('launcher app', () => {
  const settings = {
    ok: true,
    sections: [
      daemonSection(),
      {
        name: 'mystery',
        schema: { type: 'object', properties: { oddKey: { type: 'boolean' } } },
        value: {},
        restartNeeded: true,
      },
    ],
  };
  const answer: Answer = ({ path }) =>
    path === '/settings' ? ok(settings) : { kind: 'down', cause: 'no GGG in a test' };

  it('a settings.changed frame and a resync each read GET /settings once more, and an unmapped property shows its key', async () => {
    const deps = fakeDeps(answer);
    const wrapper = mount(LauncherApp, {
      props: { nowMs: () => NOW_MS },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await settle();
    const reads = (): number => deps.calls.filter((call) => call.path === '/settings').length;
    expect(reads()).toBe(1);
    expect(wrapper.findAllComponents(SectionForm)).toHaveLength(2);
    expect(wrapper.text()).toContain('oddKey');

    deps.frame('settings.changed');
    await settle();
    expect(reads()).toBe(2);
    deps.resync();
    await settle();
    expect(reads()).toBe(3);
  });

  it('shows the screen reader switch and the kept pictures under it, both off (S39 R24, R25)', async () => {
    const vision = {
      name: 'vision',
      schema: {
        type: 'object',
        properties: { enabled: { type: 'boolean' }, keepUnsure: { type: 'boolean' } },
      },
      value: { enabled: false, keepUnsure: false },
      restartNeeded: true,
    };
    const deps = fakeDeps(({ path }) =>
      path === '/settings'
        ? ok({ ok: true, sections: [vision, daemonSection()] })
        : { kind: 'down', cause: 'no GGG in a test' },
    );
    const wrapper = mount(LauncherApp, {
      props: { nowMs: () => NOW_MS },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await settle();

    expect(wrapper.findAllComponents(SectionForm)).toHaveLength(2);
    const text = wrapper.text();
    expect(text).toContain('Read prices from the screen (Alt+G)');
    expect(text.indexOf('Keep the pictures the screen reader was not sure of')).toBeGreaterThan(
      text.indexOf('Read prices from the screen (Alt+G)'),
    );
    const [screen] = wrapper.findAllComponents(SectionForm);
    expect(screen?.findAll('[role="switch"]').map((s) => s.attributes('aria-checked'))).toEqual([
      'false',
      'false',
    ]);
  });

  // D-S16-X11: trade off (no contact in the settings answer) makes no leagues read, the field says why.
  const tradeOffHint =
    'a list to pick from comes here from the trade site once your e-mail is saved and the daemon has restarted';
  const NO_CONTACT = 'Your e-mail: type it under Trade site, Contact, and press Save.';
  const NO_SESSION = 'Your sign-in to the trade site: sign in on the Path of Exile website';
  const NEEDS = 'To price items Exile Workbench needs';
  const leagueSection = (value: unknown): SettingsSection => ({
    name: 'trade',
    schema: {
      type: 'object',
      properties: { contact: { type: 'string' }, poe2League: { type: 'string' } },
    },
    value,
    restartNeeded: true,
  });
  const leagueAnswer =
    (value: unknown): Answer =>
    ({ path }) =>
      path === '/settings'
        ? ok({ ok: true, sections: [leagueSection(value)] })
        : ok({ result: [{ id: 'Forbidden Rites', realm: 'poe2', text: 'Forbidden Rites' }] });
  const leagueReads = (deps: Fake): number =>
    deps.calls.filter((call) => call.path === '/trade2/data/leagues').length;

  it('with trade off the page makes no leagues read and the league field asks for the trade section first', async () => {
    const unknown = {
      ...{ configured: '', list: 'unknown', listed: null, offered: null },
      ...{ dismissed: false, unknownSinceMs: NOW_MS },
    } as const;
    const deps = fakeDeps((call) =>
      call.path === '/status'
        ? ok({
            ...{ ...statusOf({}), leagues: { poe1: unknown, poe2: unknown } },
            modules: [{ name: 'trade', state: 'off', error: NO_CONTACT_ERROR }],
          })
        : leagueAnswer({ poe2League: '' })(call),
    );
    const wrapper = mount(LauncherApp, {
      props: { nowMs: () => NOW_MS },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await settle();
    deps.frame('settings.changed');
    await settle();
    expect(leagueReads(deps)).toBe(0);
    // With no e-mail nobody asks for the list: that it is unknown is no news.
    expect(wrapper.text()).not.toContain('league list unknown');
    expect(wrapper.text()).toContain(tradeOffHint);
    // S38 AC11: the page says what a first start lacks, and nothing once it is stored (below).
    expect(wrapper.text()).toContain(NO_CONTACT);
    expect(wrapper.findComponent(Select).exists()).toBe(false);
  });

  it("S38 AC11: one block names each missing item, the chosen game's league among them, and is gone once all are there", async () => {
    const textWith = async (
      value: unknown,
      { session, search }: { readonly session: boolean; readonly search: string },
    ): Promise<string> => {
      window.history.replaceState(null, '', search);
      const deps = fakeDeps((call) =>
        call.path === '/status' ? ok({ ...statusOf({}), session }) : leagueAnswer(value)(call),
      );
      const wrapper = mount(LauncherApp, {
        props: { nowMs: () => NOW_MS },
        global: { provide: { [HUB_DEPS]: deps } },
      });
      await settle();
      const steps = wrapper.findAll('section').find((s) => s.find('h2').text() === NEEDS);
      return steps?.text() ?? '';
    };
    const clean = await textWith({}, { session: false, search: '/?game=poe1' });
    expect(clean).toContain(NO_CONTACT);
    expect(clean).toContain(NO_SESSION);
    expect(clean).toContain('Your PoE1 league: ');
    expect(clean).not.toContain('Your PoE2 league: ');

    // A contact alone is not enough: the trade site answers only with a session.
    const half = await textWith(
      { contact: 'me@example.com' },
      { session: false, search: '/?game=poe2' },
    );
    expect(half).not.toContain(NO_CONTACT);
    expect(half).toContain(NO_SESSION);
    expect(half).toContain('Your PoE2 league: ');

    expect(await textWith({ contact: 'just a name' }, { session: true, search: '/' })).toContain(
      NO_CONTACT,
    );
    const all = { contact: 'me@example.com', poe2League: 'Dawn' };
    expect(await textWith(all, { session: true, search: '/?game=poe2' })).toBe('');
  });

  it('with trade on the page reads the leagues exactly once and lists them', async () => {
    const deps = fakeDeps(leagueAnswer({ contact: 'me@example.com', poe2League: '' }));
    const wrapper = mount(LauncherApp, {
      props: { nowMs: () => NOW_MS },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await settle();
    deps.frame('settings.changed');
    await settle();
    expect(leagueReads(deps)).toBe(1);
    expect(wrapper.text()).not.toContain(tradeOffHint);
    expect(wrapper.text()).not.toContain(NO_CONTACT);
    const options: unknown = wrapper.getComponent(Select).props('options');
    expect(options).toEqual([{ value: 'Forbidden Rites', label: 'Forbidden Rites' }]);
  });

  it('B-W1: a refused leagues read is asked again on the next resync with trade on, and a listed answer is not asked again', async () => {
    let leaguesDown = true;
    const listedAnswer = leagueAnswer({ contact: 'me@example.com', poe2League: '' });
    const deps = fakeDeps((call) =>
      call.path === '/trade2/data/leagues' && leaguesDown
        ? { kind: 'refused', status: 503, error: null }
        : listedAnswer(call),
    );
    const wrapper = mount(LauncherApp, {
      props: { nowMs: () => NOW_MS },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await settle();
    expect(leagueReads(deps)).toBe(1);
    expect(wrapper.findComponent(Select).exists()).toBe(false);

    leaguesDown = false;
    deps.resync();
    await settle();
    expect(leagueReads(deps)).toBe(2);
    const options: unknown = wrapper.getComponent(Select).props('options');
    expect(options).toEqual([{ value: 'Forbidden Rites', label: 'Forbidden Rites' }]);

    deps.resync();
    await settle();
    expect(leagueReads(deps)).toBe(2);
  });

  it('Open Hub calls window.open with /hub/', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const wrapper = mount(LauncherApp, {
      props: { nowMs: () => NOW_MS },
      global: { provide: { [HUB_DEPS]: fakeDeps(answer) } },
    });
    await settle();
    const button = wrapper.findAll('button').find((b) => b.text() === 'Open Hub');
    await button?.trigger('click');
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('/hub/');
  });
});
