<script setup lang="ts">
// The session field (S16 R44, amendment of 09.12.2026): the POESESSID sent once to the daemon's own POST /trade/session
// and cleared at once, never shown again. The page shows only whether the daemon holds a session and the send's outcome.
import { isSessionIdForm, sessionIdOf } from '@exile-workbench/contracts/session-id';
import { SESSION_LOGIN_PATH, SESSION_SAVED_EVENT } from '@exile-workbench/contracts/session-login';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Button } from '@exile-workbench/ui/components/button';
import { onMounted, onUnmounted, ref } from 'vue';
import { SESSION_REFUSED_TEXT } from '../screens/status/status-view.ts';
import { useHubDeps } from '../shell/deps.ts';

// `refused`: a stored cookie the trade site refused on its last use (PROPOSED 11.12.2026), never read as "no session".
// `login`: the overlay opened this page and can show the trade site's login window (S16 R50).
const props = defineProps<{ present: boolean | null; refused?: boolean; login?: boolean }>();
const emit = defineEmits<{ saved: [] }>();

const deps = useHubDeps();
const typed = ref('');
const outcome = ref<{ readonly ok: boolean; readonly text: string } | null>(null);
const sending = ref(false);

// Review W2: the session route's rules (S3 R4, R27) in the user's words; none names the value.
const FORM_TEXT = 'a POESESSID is 32 characters, 0-9 and a-f';
const RULE_TEXT: Readonly<Partial<Record<string, string>>> = {
  empty: 'the value is empty',
  character: 'the value holds a space or a character a cookie cannot hold',
  semicolon: 'paste the value alone, without a semicolon',
  format: FORM_TEXT,
  body: 'the page sent a request the daemon could not read',
  write: 'the daemon could not store it',
  verify: 'the daemon could not store it',
} as const;

const outcomeOf = (answer: Awaited<ReturnType<typeof deps.fetch>>) => {
  switch (answer.kind) {
    case 'ok':
      return { ok: true, text: 'saved' };
    case 'refused': {
      const why =
        (answer.rule === undefined ? undefined : RULE_TEXT[answer.rule]) ??
        answer.error?.message ??
        'the daemon did not take the value (HTTP ' + String(answer.status) + ')';
      return { ok: false, text: 'refused: ' + why };
    }
    case 'down':
      return { ok: false, text: 'refused: the daemon does not answer' };
  }
};

const send = async (): Promise<void> => {
  // The value leaves the page's state before the request: nothing keeps it after the send.
  const poesessid = sessionIdOf(typed.value);
  typed.value = '';
  if (poesessid === '') {
    return;
  }
  if (!isSessionIdForm(poesessid)) {
    outcome.value = { ok: false, text: 'refused: ' + FORM_TEXT };
    return;
  }
  sending.value = true;
  const answer = await deps.fetch('/trade/session', { method: 'POST', body: { poesessid } });
  sending.value = false;
  outcome.value = outcomeOf(answer);
  emit('saved');
};

const openLogin = (): void => {
  outcome.value = null;
  // The Configure window's handler opens the login window; nothing opens at this address.
  window.open(SESSION_LOGIN_PATH);
};

// S16 R54: the login window's session is stored; the event says only that.
const onLoginSaved = (): void => {
  outcome.value = { ok: true, text: 'saved' };
  emit('saved');
};
onMounted(() => {
  window.addEventListener(SESSION_SAVED_EVENT, onLoginSaved);
});
onUnmounted(() => {
  window.removeEventListener(SESSION_SAVED_EVENT, onLoginSaved);
});

const onSave = (): void => {
  send().catch(() => {
    sending.value = false;
    outcome.value = { ok: false, text: 'refused: the page failed to send' };
  });
};
</script>

<template>
  <section class="flex flex-col gap-2 rounded-md border border-ew-border bg-ew-panel p-3">
    <div class="flex items-center gap-3">
      <h2 class="text-ew-fs-2 font-medium">Trade session</h2>
      <Badge v-if="props.present !== null" :variant="props.present ? 'pos' : 'warn'">
        {{
          props.present
            ? 'session present'
            : props.refused === true
              ? SESSION_REFUSED_TEXT
              : 'no session'
        }}
      </Badge>
      <Badge v-if="outcome !== null" :variant="outcome.ok ? 'pos' : 'danger'">{{
        outcome.text
      }}</Badge>
    </div>
    <!-- Review S1: no <form>, so Chrome offers no save-password bubble; Enter and Save send. -->
    <div class="flex flex-wrap items-center gap-2">
      <label class="flex min-w-0 flex-1 items-center gap-2 text-ew-2">
        <span class="shrink-0">POESESSID</span>
        <input
          v-model="typed"
          type="password"
          autocomplete="off"
          spellcheck="false"
          class="h-7 min-w-0 flex-1 rounded-md border border-ew-border-int bg-ew-control px-2 text-ew-text"
          placeholder="paste the cookie value"
          @keydown.enter.prevent="onSave"
        />
      </label>
      <!-- The send empties the field: busy until its answer, off only while there is nothing to send. -->
      <Button
        type="button"
        :busy="sending"
        :disabled="!sending && typed.trim() === ''"
        @click="onSave"
        >Save</Button
      >
      <Button v-if="props.login === true" type="button" variant="outline" @click="openLogin">
        Log in
      </Button>
    </div>
    <p v-if="props.refused === true && props.present !== true" class="text-ew-fs-1 text-ew-3">
      If a search works on the trade site in your browser, paste a fresh POESESSID here. If it does
      not, it is maintenance: wait.
    </p>
    <p v-if="props.login === true" class="text-ew-fs-1 text-ew-3">
      Log in opens the trade site in a window of its own and saves the session by itself. A sign-in
      provider may refuse such a window: paste the cookie then.
    </p>
    <p class="text-ew-fs-1 text-ew-3">
      The value goes to the daemon only and is never shown again. A new value replaces the old one.
    </p>
  </section>
</template>
