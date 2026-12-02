# ScapeLite browser extension (Chrome / Edge)

ScapeLite for **Scapewatch: Idle MMO** in a normal browser tab (play.scapewatch.com), without the Electron app, the Steam launch flags or the local
watcher. It is the same overlay: Info Bars, task queue panel, Route Advisor, Lever / Tree advisors, compact crafting windows, goals, drop luck,
panel tools and the rest. **Display only**, like ScapeLite itself: it reads the game and draws panels; the one thing it forwards is the user's own
click on the queue's daily-tool icon (see the main README), and it never presses, selects or confirms anything for you.

Nothing in `overlay/` is copied by hand. `node extension/build.js` reads the plugin table of `overlay/panel-resize-watcher.js` (the list, its order,
the baked-in data tables) and bundles those same source files into `extension/dist/`. A new plugin in the watcher is in the next extension build.

## Install

### From the release (no Node needed)

1. Download `ScapeLite-Extension-<version>.zip` from the ScapeLite GitHub Release page (next to the installer; `.sha256` beside it) and unzip it into a folder that stays (the browser loads the extension from there).
2. Edge: `edge://extensions`, Chrome: `chrome://extensions`. Switch on **Developer mode**, press **Load unpacked**, choose the unzipped folder.
3. Open https://play.scapewatch.com/ (a tab that was already open needs one reload). Sign in as usual. The toolbar icon shows the state of the tab.

Update: unzip the new release over the folder, press the reload arrow of the extension, reload the game tab. There is no auto-update (no store listing).
The release build is made by CI, which has no extracted game files: the hover XP previews and raid names that need `data/raw` are empty there
(the Electron app and a local build have them). Everything else is identical.

### From the source

1. `npm run ext:build` (or `node extension/build.js`). Needs `data/raw/` (the usual `npm run extract-data`) for the hover XP previews.
2. Load `extension/dist` unpacked, as above. `npm run ext:pack` makes the same zip the release carries (`dist/ScapeLite-Extension-<version>.zip`).

## What works

Everything that only needs the page: 53 of the 55 plugins run by default (two are off by default, as in the app), including the Info Bars and menus,
the queue panel and its drag-and-drop, hover cards, Advisor / Route Advisor / Lever Advisor / Tree Advisor, Goals, Drop luck, Fortress tracker,
craft potential and the compact crafting windows, bank tools, chat panel, layouts and the layout editor, alerts bell, notification dock and
resizable windows. Your plugin settings are the ones in the game (Settings > Plugins) and live in this browser profile's storage for the game's
address. The popup has a master switch, the bridge state, **Reload plugins** and **Attach game data now**; the options page switches every
non-core plugin on or off, live, without a reload. `window.__ccReloadRequest = Date.now()` still works (it reloads the plugins, not the page).

Checked with `npm run test:extension` (real Edge, throwaway profile, the real game): host starts, 53 plugins run with no failures, ws-hook is in at
document_start, the Info Bar is drawn on the sign-in screen, no ScapeLite console errors, a plugin can be stopped and started live, the popup and
the options page render, the service worker answers.

## What is different

| ScapeLite app | Extension |
| --- | --- |
| Game state (queue times, XP per hour, quest steps) through the DevTools call `Runtime.queryObjects` over CDP | Same call through `chrome.debugger`, **only** for the install: the service worker attaches, runs the watcher's own function with `game-bridge.js`, and detaches again. The browser shows "ScapeLite started debugging this browser" for a second or two (at page load, and every few minutes while the game has no character). Switch off in the options page or in Settings > Plugins > Game Data Bridge. Without it the bridge-based features (Route Advisor numbers, queue times, Lever Advisor) have no data. |
| Settings mirrored to `State/plugin-settings.json`, restored after restarts | Not needed: the page's storage stays in the browser profile. Clearing site data for play.scapewatch.com clears the settings. |
| Chat relay, activity digest, clan hiscores, raid summaries, clan status board (Discord) | **Run in the service worker** (see below). Off until a webhook is set on the options page and the posting role is changed from the default "never". Team settings sync and the chat collector stay in the app. |
| Status light, dashboard (localhost:7777), `/sl` chat commands, welcome tour, anonymous usage ping, plugin marketplace installs | Left out: they all talk to the local watcher. |
| Logs in `Logs/`, `State/option-log.json`, task log recovery | The plugins keep their small in-page buffers (bounded), but nothing writes files. Task log and goals data stay in browser storage. |
| One instance (single-instance lock), watchdog, auto-restart, updater | Not applicable. |
| Pushover / OS notifications | The game's own notifications use the browser's Notification API (allow them for the site). Pushover is part of the watcher and not available. |
| Hot reload by the watcher | Popup **Reload plugins**, or `__ccReloadRequest`. A changed extension still needs the reload arrow on the extensions page. |

## Discord in the extension

The relay, activity digest, clan hiscores, raid summary and clan status board run in the extension's service worker. They are not rewritten: `build-discord.js`
cuts the watcher's own code out by marker (the build fails if a marker is gone) and bundles the unchanged overlay modules (`discord-sender`, `relay-core`,
`relay-lease`, `relay-events`, `clan-board-*` ...) into `dist/sw-discord.js`. The few Node pieces they use (files, sha1/sha256, path) are small shims;
the "files" live in `chrome.storage.local`. The loops that the watcher runs on its CDP connection run on a connection to the game tab (a fixed list of
questions the page answers, no eval). A minute alarm and an open port from each game tab keep the worker awake while the game is open.

* **Options page > Discord.** One field per webhook (write only: it is saved and never shown, logged or sent to a page again), a Send test button per feature, the status and the log.
* **Role (who posts).** Default **never**: this browser posts nothing shared, so it can never double what a ScapeLite PC already posts. **Own events only**, **Always** and **Auto** (needs the shared lease webhook; the extension and the app then take turns, never both) are chosen on purpose.
* **Needs a game tab open.** Chat events, raids, the roster and the rank lookups come from the page. With no game tab the loops stop and the worker posts only what is already waiting; it does not poll Discord on its own. Chrome may close an idle worker: state is saved to storage, a game tab starts it again.
* **Not in the extension:** team settings sync (needs the app's compression and a local file), the in-game /sl commands, and anything that needs a signed-in character the browser cannot see. The clan hiscores need the ws-hook, which the extension installs at page load.
* Tests: `npm run test:extdiscord` (the bundle in a VM against a fake Discord, no network), `npm run test:extension` (real browser).

## Risks and notes

* **Game rules / ToS.** The developer's ruling stands: reading and displaying is permitted, anything that acts for the player is not. The extension adds no automation. Do not post screenshots of a modified client in the game's official Discord.
* **Web store.** Not published, and not meant to be: the `debugger` permission, an extension that injects scripts into a game page and a 2 MB page bundle would be reviewed hard, and a store listing would make it a public distribution of a client modification. Keep it unpacked and personal.
* **Debugger bar.** Chrome and Edge always show the bar while the debugger is attached; there is no way around it and the extension does not try to hide it. If DevTools is open on the tab the bridge cannot attach (the popup says so).
* **Permissions.** `storage`, `debugger`, `alarms`, the game's own two addresses and Discord's webhook address (discord.com/api/webhooks, only used when a webhook is set). No other site; nothing is sent except the Discord posts you set up.
* **Not tested here:** a signed-in character (the game signs in through Steam). The bridge attaches on the sign-in screen and reports "not ok" until a character exists; if the game replaces its state objects at sign-in, it retries on its slow schedule (every 5 minutes) or press **Attach game data now**.
* **Chrome 137 and later** removed `--load-extension` from branded builds; that only affects automated testing (the test script passes `--disable-features=DisableLoadExtensionCommandLineSwitch`). Loading unpacked from the extensions page is unaffected.

## Files

* `build.js`: builds `dist/` (generated, git-ignored).
* `src/main-early.js`: page side at document_start, followed by the ws-hook plugin (must wrap WebSocket before the game does).
* `src/main-plugins.js`: the plugin host (run, stop, reload, bridge requests); the build puts every plugin in as a function.
* `src/isolated.js`: chrome.storage to page, page to service worker, popup to page.
* `src/background.js`: service worker, installs the game bridge through `chrome.debugger` and detaches; hosts the Discord features.
* `build-discord.js`, `src/sw-node.js`, `src/sw-discord-host.js`: the Discord bundle (watcher code + modules + Node shims + loops).
* `src/popup.*`, `src/options.*`, `src/ui.css`: the toolbar popup and the settings page.
