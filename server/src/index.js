import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { mcp } from './mcp.js';
import { web } from './web.js';

export { Store } from './store.js';

const DAY = 86400;

// The server's own address is only known once it is deployed, so it is read from
// the request. Cloudflare only routes this Worker's addresses to it.
const provider = origin => new OAuthProvider({
  apiRoute: '/mcp',
  apiHandler: mcp,
  defaultHandler: web,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/token',
  clientRegistrationEndpoint: '/register',
  clientIdMetadataDocumentEnabled: true,
  scopesSupported: ['outpost', 'offline_access'],
  resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
  // stays connected while Claude uses it, so the daily task doesn't need a new sign-in
  refreshTokenTTL: 180 * DAY,
  refreshTokenIdleTTL: 180 * DAY,
});

const made = new Map();
export default {
  fetch(request, env, ctx) {
    const { origin } = new URL(request.url);
    if (!made.has(origin)) made.set(origin, provider(origin));
    return made.get(origin).fetch(request, env, ctx);
  },
};
