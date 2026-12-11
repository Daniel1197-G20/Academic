/**
 * src/lib/stream/client.js
 *
 * Reusable client-side integration layer for GetStream in Studora.
 *
 * ARCHITECTURAL MANDATES:
 * - NEVER use or expose the Stream API secret in frontend code.
 * - Authenticate exclusively via the backend endpoint /api/stream/token using the user's Supabase session.
 * - Avoid duplicate client initializations across React re-renders.
 * - Safely disconnect and teardown clients on user logout or session transitions to avoid stale sessions.
 * - Clean singleton management with graceful degradation if Stream is unconfigured.
 */

import { StreamChat } from 'stream-chat';
import { StreamVideoClient } from '@stream-io/video-react-sdk';
import { api } from '../../services/api/client.js';
import { clientConfig } from '../../config/clientConfig.js';

let streamClientInstance = null;
let streamVideoClientInstance = null;
let streamVideoClientUserId = null;
let streamVideoConnectionSubscription = null;
let streamVideoUserSubscription = null;
let currentConnectedUserId = null;
let connectionPromise = null;
let connectionUserId = null;

const diagnosticId = (value) => {
  if (!value || typeof value !== 'string') return null;
  return `…${value.slice(-6)}`;
};

/** Opt-in diagnostics: run `sessionStorage.setItem('studora_stream_call_diagnostics', '1')` in DevTools. */
export function logStreamCallDiagnostic(event, details = {}) {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  try {
    if (window.sessionStorage.getItem('studora_stream_call_diagnostics') !== '1') return;
  } catch { return; }

  const safeDetails = {};
  for (const [key, value] of Object.entries(details)) {
    if (/token|secret|name|email|image|avatar/i.test(key)) continue;
    safeDetails[key] = /userId|recipientId|callerId|authId|callId|callCid/i.test(key)
      ? diagnosticId(value)
      : value;
  }
  console.info(`[studora-stream-call] ${event}`, safeDetails);
}

/**
 * Get or initialize the StreamChat client singleton.
 * Uses public API key only.
 */
export function getStreamClient(apiKeyOverride = null) {
  const apiKey = apiKeyOverride || clientConfig.stream?.apiKey;
  if (!apiKey) {
    return null;
  }

  // stream-chat SDK v9+ stores the key on `client.key`, not `client.apiKey`.
  // Using `apiKey` always returns `undefined`, causing a spurious disconnect + re-init on every call.
  const instanceKey = streamClientInstance?.key || streamClientInstance?.apiKey;
  if (!streamClientInstance || instanceKey !== apiKey) {
    if (streamClientInstance) {
      try {
        streamClientInstance.disconnectUser().catch(() => {});
      } catch (e) {}
    }
    streamClientInstance = StreamChat.getInstance(apiKey);
  }

  return streamClientInstance;
}

/**
 * Connect the current authenticated user to Stream using a server-issued token.
 * Prevents multiple simultaneous connection attempts or duplicate connections.
 *
 * @param {Object} [userOverride] - Optional user metadata { id, name, image }
 * @returns {Promise<{ client: StreamChat, userId: string }>}
 */
export async function connectStreamUser(userOverride = null) {
  // 1. Fetch token and public apiKey securely from backend
  const res = await api.getStreamToken();
  if (!res || !res.token) {
    throw new Error('Failed to retrieve GetStream token from server.');
  }

  const { token, apiKey, userId } = res;
  const client = getStreamClient(apiKey);
  if (!client) {
    throw new Error('Stream client could not be initialized with the provided API key.');
  }

  // If already connected for this exact user, reuse existing connection
  if (client.userID === userId && currentConnectedUserId === userId && client.user) {
    return { client, userId };
  }

  // If a connection is currently in flight for the same user, await it
  if (connectionPromise) {
    if (connectionUserId === userId) return connectionPromise;
    await connectionPromise.catch(() => {});
  }

  // If another user was previously connected, disconnect cleanly first
  if (currentConnectedUserId && currentConnectedUserId !== userId) {
    try {
      await client.disconnectUser();
    } catch (discErr) {
      console.warn('[stream-client] Disconnect warning during user switch:', discErr);
    }
    currentConnectedUserId = null;
    connectionUserId = null;
  }

  connectionUserId = userId;
  connectionPromise = (async () => {
    try {
      const userPayload = {
        id: userId,
        ...(userOverride?.name ? { name: userOverride.name } : {}),
        ...(userOverride?.image ? { image: userOverride.image } : {})
      };

      await client.connectUser(userPayload, token);
      currentConnectedUserId = userId;
      return { client, userId };
    } catch (err) {
      currentConnectedUserId = null;
      throw err;
    } finally {
      connectionPromise = null;
      connectionUserId = null;
    }
  })();

  return connectionPromise;
}

/**
 * Disconnect the current Stream user session and reset client state.
 * Should be called whenever the user logs out or session is terminated.
 */
export async function disconnectStreamUser() {
  // Only call disconnectUser() if there is actually a connected user on this instance.
  // Calling it on an unconnected instance produces the spurious
  // "Connection was closed because disconnectUser() was called" error.
  if (streamClientInstance && streamClientInstance.userID) {
    try {
      await streamClientInstance.disconnectUser();
    } catch (err) {
      console.warn('[stream-client] Error during user disconnect:', err);
    }
  }

  if (streamVideoClientInstance) {
    streamVideoConnectionSubscription?.();
    streamVideoUserSubscription?.unsubscribe?.();
    streamVideoConnectionSubscription = null;
    streamVideoUserSubscription = null;
    try {
      await streamVideoClientInstance.disconnectUser();
    } catch (err) {
      console.warn('[stream-client] Error during video user disconnect:', err);
    }
    streamVideoClientInstance = null;
    streamVideoClientUserId = null;
  }

  currentConnectedUserId = null;
  connectionPromise = null;
  connectionUserId = null;
}

/**
 * Get or initialize the StreamVideoClient singleton.
 * Uses public API key and authenticated session token.
 *
 * @param {Object} [userPayload] - { id, name, image }
 * @param {string} [tokenOverride] - Optional token override
 * @returns {Promise<StreamVideoClient|null>}
 */
export async function getStreamVideoClient(userPayload = null, tokenOverride = null) {
  const apiKey = clientConfig.stream?.apiKey;
  if (!apiKey) return null;

  // Retrieve token securely from backend if not provided
  let token = tokenOverride;
  let effectiveUserId = null;

  if (!token) {
    const res = await api.getStreamToken();
    if (!res || !res.token) {
      throw new Error('Failed to retrieve Stream token for video client initialization.');
    }
    token = res.token;
    effectiveUserId = res.userId;
    logStreamCallDiagnostic('token-identity', {
      authenticatedUserId: userPayload?.id,
      canonicalStreamUserId: res.userId,
      identityMatches: !userPayload?.id || userPayload.id === res.userId,
    });
  } else {
    // An override is only accepted when the already-authenticated Stream Chat
    // connection establishes which canonical identity the token belongs to.
    effectiveUserId = currentConnectedUserId;
  }

  if (!effectiveUserId) {
    throw new Error('Cannot initialize Stream Video without the server-authenticated Stream user ID.');
  }
  if (userPayload?.id && userPayload.id !== effectiveUserId) {
    throw new Error('Authenticated Studora user ID does not match the Stream token identity.');
  }

  if (streamVideoClientInstance && streamVideoClientUserId === effectiveUserId) {
    logStreamCallDiagnostic('video-client-reused', { userId: effectiveUserId });
    return streamVideoClientInstance;
  }

  // Disconnect any prior video instance
  if (streamVideoClientInstance) {
    streamVideoConnectionSubscription?.();
    streamVideoUserSubscription?.unsubscribe?.();
    streamVideoConnectionSubscription = null;
    streamVideoUserSubscription = null;
    try {
      await streamVideoClientInstance.disconnectUser();
    } catch (e) {}
    streamVideoClientInstance = null;
    streamVideoClientUserId = null;
  }

  try {
    const user = {
      id: effectiveUserId,
      ...(userPayload?.name ? { name: userPayload.name } : {}),
      ...(userPayload?.image ? { image: userPayload.image } : {})
    };

    streamVideoClientInstance = new StreamVideoClient({
      apiKey,
      user,
      token
    });
    streamVideoClientUserId = effectiveUserId;
    streamVideoConnectionSubscription = streamVideoClientInstance.on('connection.changed', (event) => {
      logStreamCallDiagnostic('video-connection-changed', {
        userId: effectiveUserId,
        online: Boolean(event.online),
      });
    });
    streamVideoUserSubscription = streamVideoClientInstance.state.connectedUser$.subscribe((connectedUser) => {
      logStreamCallDiagnostic('video-user-authentication-state', {
        userId: effectiveUserId,
        authenticated: connectedUser?.id === effectiveUserId,
      });
    });
    logStreamCallDiagnostic('video-client-created', { userId: effectiveUserId });

    return streamVideoClientInstance;
  } catch (err) {
    console.error('[stream-client] Failed to initialize StreamVideoClient:', err);
    return null;
  }
}

/**
 * Get current connected user ID or null
 */
export function getConnectedStreamUserId() {
  return currentConnectedUserId;
}
