# TodeX Native

<p align="center">
  <strong>TodeX on your phone: follow your coding agents, answer their questions and approve their actions from anywhere.</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="docs/screenshots/welcome-en.png" width="260" alt="Welcome" />
  <img src="docs/screenshots/settings-en.png" width="260" alt="Settings" />
  <img src="docs/screenshots/settings-dark-en.png" width="260" alt="Settings, dark" />
</p>

TodeX Native is the mobile app of TodeX for iOS and Android. It connects to one or more TodeX backends (`todex-agentd`), the same ones your desktop and web clients use, so every conversation, workspace and plan is there when you step away from your computer. It works in light and dark themes, in English, 简体中文, 日本語 and 한국어.

## Features

### Conversations on the go

- **Home** shows running conversations, conversations waiting for your reply or approval, today's conversations and token usage. Customize it by dragging, resizing and removing cards.
- Every backend's workspaces and conversations in one list. A conversation opens at its newest messages and follows the agent live.
- Send messages, stop a run, answer the agent's questions and approve or deny its tool requests. Get a system notification when a task finishes, needs approval or asks you something.
- Start a conversation in a workspace (or none) with the agent, model and reasoning effort you choose; rename, pin, fork and delete conversations.
- **Plan**: the per-workspace task board, with tasks you can create, edit and pin to conversations.

### Terminal

Open SSH terminals on the backend machine's hosts, with an adjustable terminal font size.

### Backends and pairing

Add a backend by scanning its pairing QR code or typing its address, then approve this phone on the backend. The app keeps an encrypted connection to each backend while it is in the foreground. **Backend groups** let a phone create a group, or join one by scanning an invite QR code from another device of the group; once approved, it can use every backend of the group.

<p align="center">
  <img src="docs/screenshots/add-backend-en.png" width="260" alt="Add backend" />
  <img src="docs/screenshots/join-group-en.png" width="260" alt="Join a backend group" />
  <img src="docs/screenshots/create-group-en.png" width="260" alt="Create a backend group" />
</p>

### Agent settings from your phone

The same backend settings as the desktop app, in your pocket:

- **CLI management**: installed and latest versions of each agent CLI, plus per-agent configuration: MCP servers, skills, plugins, environment variables, instructions, subagent templates and the raw config file, with shared MCP servers and skills and `AGENTS.md` presets.
- **Accounts**: switch between each agent's provider accounts.
- **Smart work mode**, **Agent SSH** access to hosts, and **agent desktop tools** (agent browser and Computer Use).

### Personal settings

Language, appearance (light, dark or system), terminal font size and notifications.

<p align="center">
  <img src="docs/screenshots/language-en.png" width="260" alt="Language" />
  <img src="docs/screenshots/appearance-en.png" width="260" alt="Appearance" />
  <img src="docs/screenshots/appearance-dark-en.png" width="260" alt="Appearance, dark" />
</p>

### Private by design

Everything between the phone and a backend is encrypted, and conversation history is end-to-end encrypted. A phone can read what was written after it paired; older history becomes readable once another of your devices approves it or you enter the recovery key.

## Connect to a backend

The phone must be able to reach the backend's address: start `todex-agentd` listening on the local network (`--host 0.0.0.0`) or set its `advertise_url`. Pairing is approved on the backend, in its console or with `todex-agentd pair approve <code>` on headless and container hosts.

## Install

Release builds are attached to [GitHub Releases](https://github.com/youtonghy/TodeX_native/releases) as an arm64-v8a APK and an IPA, with `SHA256SUMS.txt`. Both are unsigned, so sign them before installing:

- APK: `apksigner sign --ks <your.keystore> TodeX-<tag>-arm64-v8a-unsigned.apk` (it is already zip-aligned). Android refuses to update an install signed with a different key.
- IPA: re-sign it with your own certificate and provisioning profile (`fastlane sigh resign`, Sideloadly, AltStore and similar tools). The app needs no entitlements, so a development or ad hoc profile for your bundle ID is enough.

## Development

Check out [TodeX_protocol](https://github.com/youtonghy/TodeX_protocol) and `todex-beui` next to this repository; the app compiles both from source. `todex-beui` holds the licensed beUI Pro components the UI is built on and is private: building the app needs access to it (or your own beUI Pro license and copy of the components). `pnpm install` links `todex-beui/node_modules` to this app's packages (`scripts/link-beui.mjs`).

```
parent/
  TodeX_native/
  TodeX_protocol/
  todex-beui/
```

```bash
pnpm install
npx expo start      # open in Expo Go (SDK 58) or a development build
pnpm web            # the same app in a browser (the screenshots above come from it)
```

A development build loads its JavaScript from Metro and runs several times slower than a release build. To judge smoothness, install a release build:

```bash
pnpm android:release        # or pnpm ios:release
EXPO_PUBLIC_PERF_PROBE=1 pnpm android:release   # also logs [perf] JS thread blocks and load timings: adb logcat -s ReactNativeJS
EXPO_PUBLIC_PERF_PROBE=1 pnpm ios:release       # iOS: log stream --level info, subsystem com.facebook.react.log
```

On an iPhone signed by a free Apple ID (a Personal Team), use `pnpm ios:personal` instead: Personal Teams get no App Groups, which the Live Activity's widget extension needs, so it prebuilds `ios/` without them (and without `appleTeamId`, so Expo picks the team and renews its 7-day profile). It rewrites the committed `ios/` project; do not commit that, and restore it with `git checkout -- ios && git clean -fd ios && npx pod-install`.

Checks:

```bash
pnpm test           # session logic and protocol vectors
pnpm typecheck
pnpm lint
pnpm verify         # bundles iOS, Android and web
pnpm e2e:android --build   # end to end on Android Studio's Pixel emulators (docs/e2e-testing.md)
pnpm e2e:ios --build   # end to end on Device Hub's iPhone and iPad simulators (docs/e2e-testing.md)
```

Development builds link to **Runtime diagnostics** from the home screen, which runs the same protocol checks on the device. Pushing a `v*` tag builds the APK and IPA on GitHub's runners and attaches them to a draft release (`.github/workflows/release.yml`).

## Related repositories

- [TodeX Desktop](https://github.com/youtonghy/TodeX_desktop): the desktop app
- [TodeX Web](https://github.com/youtonghy/TodeX_web): the website and browser workbench
- [TodeX Backend](https://github.com/youtonghy/TodeX_backend): the `todex-agentd` backend that runs the agents
- [TodeX Container](https://github.com/youtonghy/TodeX_container): a Docker image with the backend and agent CLIs
- [TodeX Protocol](https://github.com/youtonghy/TodeX_protocol): the shared protocol library
