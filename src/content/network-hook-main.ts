/**
 * Entry point injected into the page's MAIN world. Starts idle; the relay switches it on only
 * while this tab is recording, then observed requests are posted back to the relay.
 */

import { installNetworkHook } from './network-hook';
import { HOOK_SOURCE, RELAY_SOURCE } from '../capture/hook-protocol';

declare global {
  interface Window {
    __websiteDataScoutHooked?: boolean;
  }
}

if (!window.__websiteDataScoutHooked) {
  window.__websiteDataScoutHooked = true;
  const targetOrigin = location.origin && location.origin !== 'null' ? location.origin : '*';
  let enabled = false;
  window.addEventListener('message', (event) => {
    if (event.source === window && event.data?.source === RELAY_SOURCE) enabled = event.data.enabled === true;
  });
  installNetworkHook(window, (entry) => window.postMessage({ source: HOOK_SOURCE, entry }, targetOrigin), () => enabled);
  // Ask the relay for the current state, in case it loaded first.
  window.postMessage({ source: HOOK_SOURCE, ready: true }, targetOrigin);
}
