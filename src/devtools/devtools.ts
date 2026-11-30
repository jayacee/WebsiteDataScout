/** DevTools page: starts the network monitor and registers the Data Scout panel. */

import { startNetworkMonitor } from './network-monitor';

startNetworkMonitor();
chrome.devtools.panels.create('Data Scout', 'icons/icon32.png', 'devtools/panel.html');
