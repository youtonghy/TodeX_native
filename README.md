# TodeX Native

The TodeX mobile client: an Expo (SDK 58, React Native New Architecture) app built with beUI Pro's React Native components (Uniwind). It connects to one or more TodeX backends (`todex-agentd`) over the end-to-end encrypted transport and history protocol shared with TodeX Desktop and TodeX Web.

## Setup

The shared protocol layer is compiled from source, so check out [TodeX_protocol](https://github.com/youtonghy/TodeX_protocol) next to this repository:

```
parent/
  TodeX_native/
  TodeX_protocol/
```

```bash
pnpm install
npx expo start
```

Open the app in Expo Go (its version must match Expo SDK 58) or a development build.

A development build loads its JavaScript from Metro in development mode and runs several times slower than the app people use. To judge how smooth it is, install a release build (it needs no Metro):

```bash
pnpm android:release        # or pnpm ios:release
EXPO_PUBLIC_PERF_PROBE=1 pnpm android:release   # also logs [perf] JS thread blocks: adb logcat -s ReactNativeJS
```

## Release builds

`.github/workflows/release.yml` builds on GitHub's runners, not EAS. Pushing a `v*` tag builds an arm64-v8a APK and an IPA and attaches them, with `SHA256SUMS.txt`, to a draft GitHub release; running the workflow by hand keeps them as workflow artifacts. Both are unsigned, so sign them before installing:

- APK: `apksigner sign --ks <your.keystore> TodeX-<tag>-arm64-v8a-unsigned.apk` (it is already zip-aligned). Android refuses to update an install signed with a different key.
- IPA: re-sign it with your own certificate and provisioning profile (`fastlane sigh resign`, Sideloadly, AltStore and similar tools). The app has no entitlements, so a development or ad hoc profile for your bundle ID is enough.

## Checks

```bash
pnpm test           # Jest (session logic, protocol vectors under Node)
pnpm typecheck
pnpm lint
pnpm verify         # bundles iOS, Android and web
```

In development builds, the home screen links to **Runtime diagnostics**, which runs the same protocol checks on the device's Hermes engine.

## What it does

- Pairs with any number of TodeX backends (scan the backend's pairing QR code or type its address) and keeps an encrypted link to each one while the app is in the foreground.
- Lists every backend's workspaces and conversations; opens a conversation from its newest messages, follows it live, and sends, stops and approves tool requests.
- Starts conversations in a workspace (or none) with the chosen agent, model and reasoning effort; renames, pins, forks and deletes them.
- Reads end-to-end encrypted history: a phone can read what was written after it paired, and older history after another device approves it or the recovery key is entered.

## Connecting to a backend

The phone must reach the backend's address: start `todex-agentd` listening on the LAN (`--host 0.0.0.0`) or configure its `advertise_url`. Pairing is approved on the backend (TUI, or `todex-agentd pair approve <code>` on headless and container hosts).
