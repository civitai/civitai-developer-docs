import { computed, ref, type ComputedRef, type Ref } from 'vue';

// OAuth with PKCE rather than the hub session cookie, so a script on this origin can never obtain a session token.

const AUTH_HUB_URL =
  (import.meta.env?.VITE_AUTH_HUB_URL as string | undefined) ?? 'https://auth.civitai.com';
const CLIENT_ID = 'civitai-developer-docs';

const USER_KEY = 'civitai-developer-docs:user';
const PENDING_KEY = 'civitai-developer-docs:sign-in';

export interface SessionUser {
  id: number;
  username?: string;
  image?: string | null;
  isModerator?: boolean;
  tier?: string;
}

interface PendingSignIn {
  state: string;
  verifier: string;
  returnTo: string;
}

const userRef: Ref<SessionUser | null> = ref(readStored());

function readStored(): SessionUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

function redirectUri(): string {
  return `${window.location.origin}/`;
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function randomString(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

async function signIn(): Promise<void> {
  const pending: PendingSignIn = {
    state: randomString(),
    verifier: randomString(),
    returnTo: window.location.pathname + window.location.search + window.location.hash,
  };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  const url = new URL('/api/auth/oauth/authorize', AUTH_HUB_URL);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    scope: 'openid',
    state: pending.state,
    code_challenge: await codeChallenge(pending.verifier),
    code_challenge_method: 'S256',
  }).toString();
  window.location.assign(url.toString());
}

function signOut(): void {
  userRef.value = null;
  localStorage.removeItem(USER_KEY);
}

async function hubPost(path: string, body: Record<string, string>): Promise<Response> {
  return fetch(new URL(path, AUTH_HUB_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
}

async function completeSignIn(code: string, pending: PendingSignIn): Promise<void> {
  const tokenRes = await hubPost('/api/auth/oauth/token', {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(),
    client_id: CLIENT_ID,
    code_verifier: pending.verifier,
  });
  if (!tokenRes.ok) throw new Error(`Sign-in failed: token exchange returned ${tokenRes.status}`);
  const { access_token: accessToken } = (await tokenRes.json()) as { access_token: string };

  const userRes = await fetch(new URL('/api/auth/oauth/userinfo', AUTH_HUB_URL), {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  void hubPost('/api/auth/oauth/revoke', { token: accessToken, client_id: CLIENT_ID });
  if (!userRes.ok) throw new Error(`Sign-in failed: userinfo returned ${userRes.status}`);

  const info = (await userRes.json()) as SessionUser;
  const user: SessionUser = {
    id: info.id,
    username: info.username,
    image: info.image,
    isModerator: info.isModerator,
    tier: info.tier,
  };
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  userRef.value = user;
}

async function handleRedirect(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state');
  const raw = sessionStorage.getItem(PENDING_KEY);
  if (!state || !raw) return;
  const pending = JSON.parse(raw) as PendingSignIn;
  if (pending.state !== state) return;
  sessionStorage.removeItem(PENDING_KEY);

  const code = params.get('code');
  if (code) await completeSignIn(code, pending);
  window.location.replace(pending.returnTo);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === USER_KEY) userRef.value = readStored();
  });
  void handleRedirect();
}

export interface UseSessionUserResult {
  user: Ref<SessionUser | null>;
  isAuthenticated: ComputedRef<boolean>;
  isModerator: ComputedRef<boolean>;
  displayName: ComputedRef<string | null>;
  signIn: () => Promise<void>;
  signOut: () => void;
}

export function useSessionUser(): UseSessionUserResult {
  const isAuthenticated = computed(() => !!userRef.value);
  const isModerator = computed(() => !!userRef.value?.isModerator);
  const displayName = computed(() => userRef.value?.username ?? null);

  return { user: userRef, isAuthenticated, isModerator, displayName, signIn, signOut };
}
