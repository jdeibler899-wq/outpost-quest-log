// Google Calendar access token. Firebase sign-in (already used for sync) is
// asked for the calendar scope too. Google gives a token that lasts about an
// hour and, in a web page, no refresh token, so when it runs out the app asks
// again with a one-tap Google window. The token stays in this browser only.

import { firebaseHandle } from './store.js';
import { SCOPE } from './gcal.js';

const KEY = 'outpost-gcal-token';

export function savedToken() {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || 'null');
    return t && t.exp > Date.now() + 60000 ? t.token : null;
  } catch { return null; }
}

export function forgetToken() { try { localStorage.removeItem(KEY); } catch {} }

// Must be called from a tap (it opens the Google window).
export async function connectGoogleCalendar() {
  const f = await firebaseHandle();
  if (!f) throw Object.assign(new Error('Firebase is not set up'), { code: 'gcal/no-firebase' });
  const provider = new f.sdk.GoogleAuthProvider();
  provider.addScope(SCOPE);
  const res = await f.sdk.signInWithPopup(f.auth, provider);
  const cred = f.sdk.GoogleAuthProvider.credentialFromResult(res);
  if (!cred?.accessToken) throw Object.assign(new Error('Google gave no calendar access'), { code: 'gcal/no-token' });
  localStorage.setItem(KEY, JSON.stringify({ token: cred.accessToken, exp: Date.now() + 55 * 60000 }));
  return cred.accessToken;
}
