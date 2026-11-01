# Agent Instructions

This repository is the TodeX native mobile client: an Expo app (Expo SDK 58, React Native 0.88, New Architecture) built with HeroUI Native (`heroui-native`) and HeroUI Native Pro (`heroui-native-pro`), styled through Uniwind (Tailwind CSS v4 for React Native). It was bootstrapped from [heroui-native-example](https://github.com/heroui-inc/heroui-native-example); the showcase app and its upstream sync have been removed, and all of `src/` is TodeX code.

## Goal and execution

- Complete the requested outcome within scope. Infer routine details from the repository and conversation; preserve unrelated behavior. Define success by the requested behavior, constraints, and verification evidence.
- Treat action requests (for example, “can you…”, “I want to…”, or “help me…”) as instructions to do the work. Continue through implementation, appropriate verification, and delivery; a plan or capability acknowledgement is not completion.
- Before starting a task that spans modules or repositories, changes product behavior, public interfaces/APIs (including the backend's `docs/API.md`), or data schemas/migrations, touches security, authentication, or permissions, or carries compatibility or deployment risk, invoke the `plan-gate` skill: investigate read-only, present its full plan, and wait for the user to approve or amend it before implementing. For these gated tasks, the approved plan is the reviewable result and authorization covers investigation and planning until approval. Simple, localized, low-risk changes proceed directly without the gate.
- Proceed with routine, reversible work already authorized by the task. Ask only for missing decisions that materially change the outcome and cannot be inferred, or for authorization not already provided. Prepare a concrete, reviewable result before requesting final approval; continue independent work while waiting. Silence is not approval.
- Carry forward prior authorization, constraints, and completed work. Apply follow-up corrections to the active task; answer side questions and then resume unless the user cancels or replaces it.

## Instruction handling

- Follow system and developer instructions first, then explicit user instructions, then applicable repository and skill guidance. Read instructions governing the changed paths and load relevant skills; resolve stale or conflicting guidance against that priority.
- Apart from the `plan-gate` rule above, do not turn routine choices or hypothetical risks into approval gates. If a file or skill causes a pause or departure from the user's intent, link the exact file (for a skill, its `SKILL.md`), quote the rule, and explain its applicability. Distinguish the requirement from your interpretation.
- When editing prompts or guidance, remove redundant or conflicting rules. Define outcomes, constraints, evidence, and completion criteria; prescribe a sequence only when order matters.

## Communication

- Use the user's language unless requested otherwise. Lead with the result or intended action; use plain language, active voice, and technical detail appropriate to the reader.
- Prefer concise paragraphs. Use lists for parallel or sequential information; avoid filler, canned conclusions, invented jargon, and contrastive phrases that introduce an unrequested alternative.
- Start tool-based work with a brief update. During sustained work, report meaningful findings and next steps. Make the final response self-contained: changes, validation, and blockers; distinguish completed work, proposals, and unrun checks.

## Tools, delegation, and verification

- Use `rg` for repository searches. Batch independent searches and reads; sequence dependent operations and conflicting writes. Ground decisions in observed repository and tool results.
- Delegate bounded, independent subtasks when supported by the active harness and parallel work improves speed or quality. Specify scope, file ownership, and expected evidence; review and integrate results. Handle small, tightly coupled edits locally. Keep inter-agent messages readable.
- Reuse repository patterns and inspect the final diff for unintended changes. For documentation-only edits, check content, links, and `git diff --check`.
- Checks: `pnpm test` (Jest, `jest-expo` preset, `src/**/*.test.ts(x)`), `pnpm typecheck`, `pnpm lint`, and `pnpm verify` (`expo export --platform all`, bundling iOS, Android and web with the protocol sources, which catches resolution and packaging problems). Run `npx expo install --check`, `pnpm peers check` and `pnpm audit --prod` after any dependency change.
- Jest runs under Node, not Hermes. Code whose behaviour depends on the engine (crypto, `TextDecoder`, `URL`, regex features) is covered by `src/dev/diagnostics.ts`, which Jest runs and which the development-only `/dev/diagnostics` screen runs on a real device; extend it when adding such code, and say when a device run is still outstanding.
- Add tests for meaningful behavior or regression risks. Avoid tests that merely mirror a low-impact edit. Once required checks pass, broaden or repeat them only for new changes, failures, or unresolved concerns; then deliver.
- If blocked, try an available fallback within scope and finish independent work. Report the specific blocker, checks not run, and smallest next step. Never present an attempted tool call or a planned check as successful execution.

## Expo and React Native

- The package manager is pnpm (`pnpm-lock.yaml`, isolated `node_modules` under `node_modules/.pnpm`); do not add an npm or yarn lockfile. Add or upgrade native and Expo modules with `npx expo install <pkg>` (it uses pnpm here) so versions match the SDK; never hand-edit them to versions `expo install --check` rejects. Plain JS libraries may use `pnpm add`. Tooling that walks `node_modules` must accept the `.pnpm` store paths (the Jest `transformIgnorePatterns` allow-list does).
- `pnpm-workspace.yaml` holds the pnpm settings: `allowBuilds` lists the only dependencies whose install scripts may run (each with its reason; review a new one before allowing it, pnpm fails the install on unreviewed scripts), and `minimumReleaseAgeExclude` the releases installed before pnpm's release-age window passed.
- `overrides` in `pnpm-workspace.yaml` patch vulnerable transitive dependencies (`glob` 9+, `minimatch` 9+, `brace-expansion` 1.x, `figlet` under the `heroui-pro` CLI); pnpm does not read npm's `package.json` `overrides`. A range-keyed override must include its own target (`glob@>=9.0.0` → `^14.0.2`): a key that excludes the version it installs stops matching on the next install, and the lockfile flips back and forth. Keep them until the parents ship fixed ranges; after a dependency change, check that `pnpm install --frozen-lockfile` passes, then `pnpm audit`. The bar is `pnpm audit --prod` reporting no vulnerabilities. The full audit still lists dev-only tooling: `minimatch@3` under ESLint plugins (`eslint-plugin-import`, `eslint-plugin-react`, `@eslint/eslintrc`) that call APIs minimatch 11 removed, and `deepmerge` under Jest's config loader (no fixed release). Neither sees untrusted input; do not force-override them.
- `@todex/protocol/*` compiles from `../TodeX_protocol/src` (the protocol repo must be checked out next to this one), and `@todex/protocol-fixtures/*` points at its shared test vectors. `metro.config.js`, `tsconfig.json` `paths` and the Jest `moduleNameMapper` each map both, and force `@noble/*` to this app's copy so a second copy under `../TodeX_protocol/node_modules` is never bundled; keep the three in step. `@noble/*` versions follow the desktop's. Protocol code that is not platform-specific belongs in the protocol repo, not here.
- `src/platform/polyfills.ts` is imported first by the root layout and fills what Hermes lacks (`crypto.getRandomValues` / `randomUUID` via `expo-crypto`, a fatal-capable `TextDecoder`, a complete `URL`), each only when a behaviour probe fails. Device secrets go to `expo-secure-store`; other persisted data to AsyncStorage.
- On iOS the native stack header is transparent (SDK 58): a screen's root `ScrollView`/`FlatList` takes `contentInsetAdjustmentBehavior="automatic"`, and a screen without one sets `headerTransparent: false`. The root layout's `ThemeProvider` gives headers and screen backgrounds the HeroUI colours in light and dark. Uniwind maps `className` only on React Native's own components: use `src/components/safe-area-view.tsx` instead of `react-native-safe-area-context`'s `SafeAreaView`, and wrap other third-party views with `withUniwind`.
- The app runs on the New Architecture with Reanimated 4 and `react-native-worklets`; keep `babel.config.js` and `metro.config.js` (uniwind types go to `src/uniwind-types.d.ts`) consistent with that.
- Expo Go only runs the app when its version matches the project's Expo SDK. Modules Expo Go does not ship (for example Skia used by Pro charts) need a development build (`npx expo run:android` / `run:ios` or EAS).

## Frontend UI (HeroUI Native + Pro)

- All user-facing UI uses HeroUI Native components (`heroui-native`) and, where the OSS set lacks a component, HeroUI Native Pro (`heroui-native-pro`: date pickers, charts, steppers, number fields, and so on). Prefer them and the theme's semantic tokens (`bg-background`, `text-foreground`, `bg-accent`, …) over hand-built lookalikes or raw palette colors.
- Every time you build or change UI, invoke the `heroui-native` skill (and `heroui-native-pro` for Pro components) and query the HeroUI Native MCP server (`get_component_docs`, `get_docs`, `get_theme_variables`) before writing code. Do not rely on memory of the compound component APIs. Use `onPress`, never `onClick`.
- `global.css` (project root) imports `heroui-native/styles` and `heroui-native-pro/styles` and declares `@source` for both packages' `lib/`; keep both pairs when editing it. The app root must stay wrapped in `HeroUINativeProvider`.
- Strings go through `t()` / `useT()` from `src/i18n` (the desktop's keyed pattern, `en` and `zh-CN`). `zh-CN` must define every key (a type error otherwise). Keys shared with TodeX_desktop keep its wording: copy them from `../TodeX_desktop/src/renderer/i18n/messages/` rather than rewording.
- `heroui-native-pro` is a licensed package: its postinstall downloads the real build into `node_modules` using the HeroUI Pro login (`npx heroui-pro login`) or the `HEROUI_AUTH_TOKEN` environment variable in CI/EAS. Never commit, log, echo, or hard-code a HeroUI Pro token or setup code, and never paste one into commands, files, MCP tool arguments, or messages. If neither a login nor `HEROUI_AUTH_TOKEN` is available, stop before reinstalling Pro and report it. Without a login the postinstall leaves the unlicensed stub (no `lib/`, no component subpaths; Metro then fails with `Unable to resolve module heroui-native-pro/…`). Restoring the same version from this machine's own HeroUI cache is fine, downloading again is not: `cp -a ~/.heroui/cache/react-native/<version>/. "$(readlink -f node_modules/heroui-native-pro)"/`. Any reinstall can bring the stub back, so check `node_modules/heroui-native-pro/lib` after installing.
- Import Pro components from their subpath (`heroui-native-pro/progress-circle`), not the package root, so screens do not load every Pro component. Every Pro component pulls in Skia (`react-native-skia`, only used by charts) through an optional require in Pro's shared internals. The app uses no Pro charts, so `metro.config.js` resolves Skia to an empty module on every platform: Expo Go's Skia build does not match the package ("did not install the worklet serializer helper") and web's needs CanvasKit. Adding a Pro chart means removing that and moving to a development build.
- Pro peers are declared in `package.json` (`react-native-skia` is Skia's unscoped package, `react-native-pager-view`, `react-native-reanimated-dnd`, `@internationalized/*`, `d3-*`, …); keep them when pruning dependencies.

## Code conventions

- TypeScript is strict. Do not use `any`, non-null assertions, or casts through `unknown`. Match the surrounding style.
- Routes live in `src/app` (Expo Router, typed routes); feature code outside it.
- Session logic lives in `src/session` as plain classes over small external stores (`session/store.ts`), with dependencies injected so Jest can drive them; screens read it through `useStore` hooks. One `BackendLink` per paired backend (`session/links.ts`) owns the sealed socket and its commands; per-backend services (history keys, conversations) listen to link events instead of reaching into sockets. Port behaviour from the desktop's `src/renderer/session` rather than inventing new rules, and say so in a comment.
- The chat composer (`components/chat/chat-composer.tsx`) follows the desktop's: attachments upload as soon as they are added (`session/uploads.ts`, `PUT /v2/uploads` over the sealed link) and the prompt names the uploaded paths; model, permission mode and work mode are remembered per backend and agent (`session/models.ts`); a draft's agent can change until its first send. Pickers, clipboard and file reading are platform code in `platform/attachments.ts`, so session code stays testable in Jest. Picked and pasted images over 1 MB or 2048 px are re-encoded as 2048 px JPEG first: the backend hands images to the agent in one base64 protocol line capped at 4 MiB. On iOS, clipboard paste uses the system Paste control (`ClipboardPasteButton`), since a programmatic read can come back empty without a prompt; injected simulator taps cannot press it.

## Sibling repositories (cross-repo access)

TodeX lives in sibling checkouts under the same parent directory:

- `../TodeX_backend` — Rust backend/API server `todex-agentd` (`docs/API.md` holds the API contract)
- `../TodeX_protocol` — shared TypeScript protocol layer (`@todex/protocol`); it must stay free of `react-native`/`expo-*` imports, so platform code (for example NetInfo) belongs in this app
- `../TodeX_desktop` — Electron desktop client; reference for screens, session logic and product behavior
- `../TodeX_web` — Web client; mirrors the desktop renderer
- `../TodeX_container` — Docker image (`todex-agentd` + agent CLIs) that the clients pair with; its pairing, config-sync and path-mapping flows are described in its `docs/PLAN.md`

When a task requires it — aligning client calls with the backend API contract, consuming the shared protocol layer, matching desktop/web behavior, or a change that explicitly spans repos — read and edit those sibling repositories directly at their paths, even though they sit outside this repository. Follow each repo's own `AGENTS.md` while working inside it. Commit and push in each repository separately per its Git delivery rules; never mix another repo's changes into this repository's commits.

## Git delivery

- Before starting each task, sync with the remote so the work is based on the latest code: `git fetch`, then fast-forward the current branch to its upstream (`git pull --ff-only`), and create any task worktree from the updated branch. If the fast-forward is blocked (diverged history, or uncommitted changes in the same files), do not stash, reset, or rebase the user's work; base the task on the fetched upstream instead (for example, a worktree from `origin/<branch>`) and mention it in the final response.
- Do every complex task — anything beyond a parameter change or a few localized lines — in a dedicated Git worktree on its own branch, not in the main checkout, which may hold the user's uncommitted work. Install dependencies inside the worktree (`pnpm install`, which needs the HeroUI Pro login for `heroui-native-pro`, or the cache restore above) before running checks.
- Hand the result back locally: bring the branch into the main checkout (fast-forward or cherry-pick) without modifying the user's uncommitted changes, rerun the relevant checks there, then remove the worktree and its branch.
- After completing each task, create one or more Git commits for the changes made in that task.
- Group commits by change category or repository responsibility when the task includes unrelated changes.
- Run the relevant validation commands before committing whenever practical, and mention any validation that could not be run.
- Push the created commits to the current branch's upstream remote (`origin`, `git@github.com:youtonghy/TodeX_native.git`) after committing. The `heroui` remote is the original `heroui-inc/heroui-native-example`; fetch from it for reference only and never push to it.
- If committing or pushing is blocked, report the blocker explicitly and leave the working tree status clear in the final response.
- Do not include unrelated local changes in a task commit. Preserve user changes unless the user explicitly asks to modify or discard them.
