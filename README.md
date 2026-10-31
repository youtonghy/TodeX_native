# TodeX Native

The TodeX mobile client: an Expo (SDK 58, React Native New Architecture) app built with HeroUI Native and HeroUI Native Pro. It connects to one or more TodeX backends (`todex-agentd`) over the end-to-end encrypted transport and history protocol shared with TodeX Desktop and TodeX Web.

## Setup

The shared protocol layer is compiled from source, so check out [TodeX_protocol](https://github.com/youtonghy/TodeX_protocol) next to this repository:

```
parent/
  TodeX_native/
  TodeX_protocol/
```

`heroui-native-pro` is licensed: sign in once with `npx heroui-pro login` (or set `HEROUI_AUTH_TOKEN`) before installing.

```bash
npm install
npx expo start
```

Open the app in Expo Go (its version must match Expo SDK 58) or a development build.

## Checks

```bash
npm test            # Jest (session logic, protocol vectors under Node)
npm run typecheck
npm run lint
npm run verify      # bundles iOS, Android and web
```

In development builds, the home screen links to **Runtime diagnostics**, which runs the same protocol checks on the device's Hermes engine.

## What it does

- Pairs with any number of TodeX backends (scan the backend's pairing QR code or type its address) and keeps an encrypted link to each one while the app is in the foreground.
- Lists every backend's workspaces and conversations; opens a conversation from its newest messages, follows it live, and sends, stops and approves tool requests.
- Starts conversations in a workspace (or none) with the chosen agent, model and reasoning effort; renames, pins, forks and deletes them.
- Reads end-to-end encrypted history: a phone can read what was written after it paired, and older history after another device approves it or the recovery key is entered.

## Connecting to a backend

The phone must reach the backend's address: start `todex-agentd` listening on the LAN (`--host 0.0.0.0`) or configure its `advertise_url`. Pairing is approved on the backend (TUI, or `todex-agentd pair approve <code>` on headless and container hosts).
