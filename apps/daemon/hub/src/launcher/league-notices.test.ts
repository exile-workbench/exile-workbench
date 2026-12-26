// @layer module. S16 AC45 (amendment of 09.12.2026, component): the Configure page's league notices and session field
// over a fake HUB_DEPS (HS9): the offer, Switch until /status names the league, a refused switch keeping the old league,
// Dismiss, and the session value sent once and cleared.
// @vitest-environment happy-dom
import type { LeagueWatch } from '@exile-workbench/contracts';
import { CONTACT_WAITS_ERROR, NO_CONTACT_ERROR } from '@exile-workbench/contracts/status';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import type { z } from 'zod';
import { statusOf } from '../hub-daemon.testing.ts';
import type { HubAnswer, HubInit, HubRead } from '../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../shell/deps.ts';
import LauncherApp from './LauncherApp.vue';

const M1 = statusOf({ poe2League: 'Forbidden Rites' });
// A canary of the POESESSID's form (32 hex).
const CANARY = 'c0ffee00c0ffee00c0ffee00c0ffee00';

const watch = (over: Partial<LeagueWatch>): LeagueWatch => ({
  configured: 'Forbidden Rites',
  list: 'known',
  listed: true,
  offered: null,
  dismissed: false,
  readAtMs: 1,
  unknownSinceMs: null,
  error: null,
  ...over,
});

type World = {
  poe2: LeagueWatch;
  session: boolean;
  sessionRefused?: boolean;
  /** The trade module's error in /status. */
  tradeError?: string;
  switchAnswer: HubRead<unknown>;
  sessionAnswer: HubAnswer;
  readonly calls: { readonly path: string; readonly init: HubInit | undefined }[];
  readonly posts: { readonly path: string; readonly body: unknown }[];
};

const answerOf = (world: World, path: string, init: HubInit | undefined): HubRead<unknown> => {
  if (path === '/status') {
    const leagues = { poe1: watch({ configured: '', listed: null }), poe2: world.poe2 };
    const refused = world.sessionRefused === true ? { sessionRefused: true } : {};
    return {
      kind: 'ok',
      status: 200,
      value: {
        ...{ ...M1, session: world.session, ...refused, leagues },
        modules: [{ name: 'trade', state: 'off', error: world.tradeError ?? null }],
      },
    };
  }
  if (path === '/leagues/switch') {
    return world.switchAnswer;
  }
  if (path === '/leagues/switch') {
    return { kind: 'ok', status: 200, value: init?.body };
  }
  const trade = {
    name: 'trade',
    schema: null,
    value: { contact: 'you@example.com' },
    restartNeeded: true,
  };
  return { kind: 'ok', status: 200, value: { ok: true, sections: [trade] } };
};

const depsOf = (world: World): HubDeps => ({
  read: async <T>(path: string, schema: z.ZodType<T>, init?: HubInit): Promise<HubRead<T>> => {
    world.calls.push({ path, init });
    const raw = answerOf(world, path, init);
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
  fetch: async (path: string, init?: HubInit): Promise<HubAnswer> => {
    world.posts.push({ path, body: init?.body });
    return Promise.resolve(world.sessionAnswer);
  },
  on: () => () => undefined,
  onResync: () => () => undefined,
});

const settle = async (): Promise<void> => {
  for (let tick = 0; tick < 8; tick += 1) {
    await nextTick();
  }
};

const worldOf = (poe2: LeagueWatch): World => ({
  poe2,
  session: false,
  switchAnswer: {
    kind: 'ok',
    status: 200,
    value: { ok: true, game: 'poe2', league: 'Conquerors of Wraeclast' },
  },
  sessionAnswer: { kind: 'ok', status: 200, body: { ok: true } },
  calls: [],
  posts: [],
});

const mountOf = async (world: World) => {
  const wrapper = mount(LauncherApp, {
    props: { nowMs: () => 0 },
    global: { provide: { [HUB_DEPS]: depsOf(world) } },
  });
  await settle();
  return wrapper;
};

const buttonOf = (wrapper: Awaited<ReturnType<typeof mountOf>>, text: string) => {
  const found = wrapper.findAll('button').find((button) => button.text() === text);
  if (found === undefined) {
    throw new Error(`no ${text} button`);
  }
  return found;
};

describe('Configure league notices', () => {
  it('a new league offers Switch; a click posts once and shows switched once /status names it', async () => {
    const world = worldOf(watch({ offered: 'Conquerors of Wraeclast' }));
    const wrapper = await mountOf(world);
    expect(wrapper.text()).toContain('New PoE2 league: Conquerors of Wraeclast');

    world.poe2 = watch({ configured: 'Conquerors of Wraeclast' });
    await buttonOf(wrapper, 'Switch').trigger('click');
    await settle();

    const switches = world.calls.filter((call) => call.path === '/leagues/switch');
    expect(switches.map((call) => call.init)).toEqual([
      { method: 'POST', body: { game: 'poe2', league: 'Conquerors of Wraeclast' } },
    ]);
    expect(wrapper.text()).toContain('PoE2 switched to Conquerors of Wraeclast');
  });

  // A stale trade form saved after a switch would write the old league back: the page re-reads /settings itself,
  // with no settings.changed frame (the bus may be down).
  it('a switch re-reads GET /settings with no bus frame, so the trade form names the new league', async () => {
    const world = worldOf(watch({ offered: 'Conquerors of Wraeclast' }));
    const wrapper = await mountOf(world);
    const settingsReads = (): number =>
      world.calls.filter((call) => call.path === '/settings').length;
    expect(settingsReads()).toBe(1);

    world.poe2 = watch({ configured: 'Conquerors of Wraeclast' });
    await buttonOf(wrapper, 'Switch').trigger('click');
    await settle();
    expect(settingsReads()).toBe(2);
  });

  it('a refused switch names the reason and the league that stays', async () => {
    const world = worldOf(watch({ listed: false, offered: 'Conquerors of Wraeclast' }));
    world.switchAnswer = {
      kind: 'refused',
      status: 409,
      error: { code: 'conflict', message: 'the league list is unknown, nothing was changed' },
    };
    const wrapper = await mountOf(world);
    expect(wrapper.text()).toContain('Your PoE2 league Forbidden Rites is no longer listed');

    // Review W4: the loud notice's button names the league it moves to.
    await buttonOf(wrapper, 'Switch to Conquerors of Wraeclast').trigger('click');
    await settle();
    expect(wrapper.text()).toContain(
      'Switch failed: the league list is unknown, nothing was changed. Forbidden Rites stays',
    );
  });

  it('an unknown list is a quiet line with no action', async () => {
    const world = worldOf(
      watch({ list: 'unknown', listed: null, readAtMs: null, unknownSinceMs: 0 }),
    );
    const wrapper = await mountOf(world);
    expect(wrapper.text()).toContain('PoE2 league list unknown since');
    expect(wrapper.findAll('button').map((button) => button.text())).not.toContain('Switch');
  });

  it.each([
    { state: 'with no e-mail', tradeError: NO_CONTACT_ERROR, restart: false },
    { state: 'with one that waits for a restart', tradeError: CONTACT_WAITS_ERROR, restart: true },
  ])(
    '$state nobody asks for the list, so nothing is said of it; a restart owed: $restart',
    async ({ tradeError, restart }) => {
      const unknown = watch({ list: 'unknown', listed: null, readAtMs: null, unknownSinceMs: 0 });
      const world = { ...worldOf(unknown), tradeError };
      const wrapper = await mountOf(world);
      expect(wrapper.text()).not.toContain('league list unknown');
      expect(wrapper.text().includes('Your e-mail is saved')).toBe(restart);
      // The daemon would refuse it: a red line in the console for a state that is expected.
      expect(world.calls.map(({ path }) => path)).not.toContain('/trade2/data/leagues');
    },
  );

  it('Dismiss posts the offered league', async () => {
    const world = worldOf(watch({ offered: 'Conquerors of Wraeclast' }));
    const wrapper = await mountOf(world);
    await buttonOf(wrapper, 'Dismiss').trigger('click');
    await settle();
    expect(
      world.calls.filter((call) => call.path === '/leagues/dismiss').map((c) => c.init),
    ).toEqual([{ method: 'POST', body: { game: 'poe2', league: 'Conquerors of Wraeclast' } }]);
  });

  it('Save keeps the focus while the session value is on its way', async () => {
    const world = worldOf(watch({}));
    const answered = Promise.withResolvers<undefined>();
    const deps = depsOf(world);
    const slow: HubDeps['fetch'] = async (path, init) => {
      await answered.promise;
      return deps.fetch(path, init);
    };
    const wrapper = mount(LauncherApp, {
      props: { nowMs: () => 0 },
      global: { provide: { [HUB_DEPS]: { ...deps, fetch: slow } } },
      attachTo: document.body,
    });
    await settle();
    await wrapper.find('input[type="password"]').setValue(CANARY);
    const save = buttonOf(wrapper, 'Save');
    save.element.focus();
    await save.trigger('click');
    await settle();
    expect([save.element.disabled, save.attributes('aria-disabled')]).toEqual([false, 'true']);
    expect(document.activeElement).toBe(save.element);
    answered.resolve(undefined);
    await settle();
    expect(wrapper.text()).toContain('saved');
    wrapper.unmount();
  });

  it('the session value is sent once to POST /trade/session, a pasted POESESSID= taken off, and the field is empty after', async () => {
    const world = worldOf(watch({}));
    const wrapper = await mountOf(world);
    expect(wrapper.text()).toContain('no session');
    const input = wrapper.find('input[type="password"]');
    await input.setValue(`POESESSID=${CANARY}`);
    world.session = true;
    // Review S1: no <form> (Chrome's save-password bubble); Enter in the field sends.
    expect(wrapper.find('form').exists()).toBe(false);
    await input.trigger('keydown', { key: 'Enter' });
    await settle();

    expect(world.posts).toEqual([{ path: '/trade/session', body: { poesessid: CANARY } }]);
    expect(input.element).toHaveProperty('value', '');
    expect(wrapper.text()).toContain('saved');
    expect(wrapper.text()).toContain('session present');
    expect(wrapper.html()).not.toContain(CANARY);
  });

  it('a stored cookie the trade site refused reads refused, never no session (PROPOSED 11.12.2026)', async () => {
    const world = { ...worldOf(watch({})), sessionRefused: true };
    const wrapper = await mountOf(world);

    expect(wrapper.text()).toContain('refused by the trade site');
    expect(wrapper.text()).not.toContain('no session');
    // The panel's tooltip check, reachable by keyboard here (review): a stored cookie means the trade module is on.
    expect(wrapper.text()).toContain(
      'If a search works on the trade site in your browser, paste a fresh POESESSID here. If it does not, it is maintenance: wait.',
    );
  });

  // Review W2: the field checks the form itself and names the daemon's rule in plain words, never the value.
  it('a value not of the POESESSID form is refused in the page with nothing sent; a daemon rule shows in plain words', async () => {
    const world = worldOf(watch({}));
    const wrapper = await mountOf(world);
    const input = wrapper.find('input[type="password"]');
    await input.setValue('feedface0bad');
    await buttonOf(wrapper, 'Save').trigger('click');
    await settle();
    expect(world.posts).toEqual([]);
    expect(wrapper.text()).toContain('refused: a POESESSID is 32 characters, 0-9 and a-f');
    expect(wrapper.html()).not.toContain('feedface0bad');

    world.sessionAnswer = { kind: 'refused', status: 500, error: null, rule: 'write' };
    await input.setValue(CANARY);
    await buttonOf(wrapper, 'Save').trigger('click');
    await settle();
    expect(wrapper.text()).toContain('refused: the daemon could not store it');
    expect(wrapper.html()).not.toContain(CANARY);
  });
});
