import { computed, ref, type ComputedRef, type Ref } from 'vue';

const STORAGE_KEY = 'civitai-developer-docs:token';
const EXPIRES_KEY = 'civitai-developer-docs:token-expires-at';
const KEY_ENDPOINT = 'https://civitai.com/api/user/orchestrator-key';

const tokenRef: Ref<string | null> = ref(readStored(STORAGE_KEY));
const expiresAtRef: Ref<string | null> = ref(readStored(EXPIRES_KEY));
const requesting: Ref<boolean> = ref(false);
const keyError: Ref<string | null> = ref(null);
// Ticked once a minute so `expired` re-evaluates without a reload.
const nowRef: Ref<number> = ref(Date.now());

function readStored(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // localStorage may be unavailable (private mode); the reactive ref still works for this session.
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) tokenRef.value = e.newValue;
    if (e.key === EXPIRES_KEY) expiresAtRef.value = e.newValue;
  });
  setInterval(() => {
    nowRef.value = Date.now();
  }, 60_000);
}

/**
 * Ask civitai.com for a key for the signed-in user. Runs only when called
 * (a button click); nothing is fetched on page load.
 */
async function requestKey(): Promise<boolean> {
  if (requesting.value) return false;
  requesting.value = true;
  keyError.value = null;
  try {
    const res = await fetch(KEY_ENDPOINT, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (res.status === 401 || res.status === 403) {
      keyError.value = 'Sign in to civitai.com first';
      return false;
    }
    if (res.status === 429) {
      keyError.value = 'Too many keys requested, try again later';
      return false;
    }
    if (!res.ok) {
      keyError.value = `Could not get a key (${res.status})`;
      return false;
    }
    const data = (await res.json()) as { key?: string; expiresAt?: string };
    if (!data?.key) {
      keyError.value = 'Could not get a key (unexpected response)';
      return false;
    }
    tokenRef.value = data.key;
    expiresAtRef.value = data.expiresAt ?? null;
    writeStored(STORAGE_KEY, data.key);
    writeStored(EXPIRES_KEY, data.expiresAt ?? null);
    return true;
  } catch {
    keyError.value = 'Could not reach civitai.com';
    return false;
  } finally {
    requesting.value = false;
  }
}

export interface UseAuthTokenResult {
  token: Ref<string | null>;
  hasToken: ComputedRef<boolean>;
  masked: ComputedRef<string>;
  setToken: (value: string) => void;
  clearToken: () => void;
  expiresAt: Ref<string | null>;
  expired: ComputedRef<boolean>;
  requestKey: () => Promise<boolean>;
  requesting: Ref<boolean>;
  keyError: Ref<string | null>;
}

export function useAuthToken(): UseAuthTokenResult {
  const hasToken = computed(() => !!tokenRef.value);
  const masked = computed(() => {
    const t = tokenRef.value;
    if (!t) return 'not set';
    if (t.length <= 4) return '••••';
    return `••••${t.slice(-4)}`;
  });
  const expired = computed(() => {
    if (!tokenRef.value || !expiresAtRef.value) return false;
    const t = Date.parse(expiresAtRef.value);
    return Number.isFinite(t) && t <= nowRef.value;
  });

  function setToken(value: string) {
    const trimmed = value.trim();
    if (!trimmed) {
      clearToken();
      return;
    }
    tokenRef.value = trimmed;
    // A pasted key has no known expiry.
    expiresAtRef.value = null;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, trimmed);
      writeStored(EXPIRES_KEY, null);
    }
  }

  function clearToken() {
    tokenRef.value = null;
    expiresAtRef.value = null;
    keyError.value = null;
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(STORAGE_KEY);
      writeStored(EXPIRES_KEY, null);
    }
  }

  return {
    token: tokenRef,
    hasToken,
    masked,
    setToken,
    clearToken,
    expiresAt: expiresAtRef,
    expired,
    requestKey,
    requesting,
    keyError,
  };
}
