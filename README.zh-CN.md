# TodeX Native

<p align="center">
  <strong>手机上的 TodeX：随时随地跟进你的编程 Agent，回答它的问题，批准它的操作。</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="docs/screenshots/welcome-zh.png" width="260" alt="欢迎页" />
  <img src="docs/screenshots/settings-zh.png" width="260" alt="设置" />
  <img src="docs/screenshots/settings-dark-zh.png" width="260" alt="设置（深色）" />
</p>

TodeX Native 是 TodeX 的 iOS 和 Android 移动端应用。它连接一个或多个 TodeX 后端（`todex-agentd`），与桌面端和 Web 端用的是同一批后端，所以离开电脑后，所有对话、工作区和计划依然都在手边。支持浅色与深色主题，界面语言有 English、简体中文、日本語、한국어。

## 功能

### 随时跟进对话

- **首页** 展示运行中的对话、等待你回复或授权的对话、今日对话数与 Token 用量，卡片可以拖动排序、调整大小和移除。
- 所有后端的工作区和对话集中在一个列表里。打开对话会定位到最新消息，并实时跟进 Agent 的进展。
- 发送消息、停止运行、回答 Agent 的问题，批准或拒绝它的工具调用请求。任务完成、需要授权或 Agent 提问时，会收到系统通知。
- 选择 Agent、模型和思考强度，在某个工作区（或不选工作区）发起对话；对话可重命名、置顶、分叉和删除。
- **计划**：按工作区划分的任务看板，可以新建、编辑任务，并把任务固定到对话上。

### 终端

在后端机器的主机上打开 SSH 终端，终端字号可调。

### 后端与配对

扫描后端的配对二维码或输入地址即可添加后端，然后在后端上批准这台手机。应用在前台时，会与每个后端保持加密连接。通过 **后端组**，手机可以创建一个组，或扫描组内其他设备给出的邀请二维码加入；获批后即可使用组内的所有后端。

<p align="center">
  <img src="docs/screenshots/add-backend-zh.png" width="260" alt="添加后端" />
  <img src="docs/screenshots/join-group-zh.png" width="260" alt="加入后端组" />
  <img src="docs/screenshots/create-group-zh.png" width="260" alt="创建后端组" />
</p>

### 在手机上管理 Agent

与桌面端相同的后端设置，装进口袋：

- **CLI 管理**：每个 Agent CLI 的已装版本和最新版本，以及按 Agent 划分的配置：MCP 服务器、Skill、插件、环境变量、指令、子 Agent 模板和原始配置文件，还有共享的 MCP 服务器、Skill 和 `AGENTS.md` 预设。
- **账户**：在每个 Agent 的多个服务商账号之间切换。
- **智能工作模式**、主机的 **智能体 SSH** 访问，以及 **Agent 桌面工具**（Agent 浏览器与 Computer Use）。

### 个人设置

语言、外观（浅色、深色或跟随系统）、终端字号和通知。

<p align="center">
  <img src="docs/screenshots/language-zh.png" width="260" alt="语言" />
  <img src="docs/screenshots/appearance-zh.png" width="260" alt="外观" />
  <img src="docs/screenshots/appearance-dark-zh.png" width="260" alt="外观（深色）" />
</p>

### 隐私优先

手机与后端之间的所有通信都经过加密，对话历史端到端加密。手机可以读取它配对之后写入的内容；更早的历史需要你的另一台设备批准，或输入恢复密钥后才能读取。

## 连接后端

手机必须能访问后端的地址：让 `todex-agentd` 监听局域网（`--host 0.0.0.0`），或设置它的 `advertise_url`。配对在后端上批准：在后端控制台中操作，无界面主机和容器上则用 `todex-agentd pair approve <code>`。

## 安装

发行版以 arm64-v8a APK 和 IPA 的形式附在 [GitHub Releases](https://github.com/youtonghy/TodeX_native/releases) 上，并附 `SHA256SUMS.txt`。两者都未签名，安装前请先签名：

- APK：`apksigner sign --ks <your.keystore> TodeX-<tag>-arm64-v8a-unsigned.apk`（已做 zip 对齐）。Android 不允许用不同密钥签名的包覆盖已安装的应用。
- IPA：用你自己的证书和描述文件重新签名（`fastlane sigh resign`、Sideloadly、AltStore 等工具）。应用不需要任何 entitlement，你的 Bundle ID 对应的开发或 Ad Hoc 描述文件即可。

## 开发

在本仓库旁边检出 [TodeX_protocol](https://github.com/youtonghy/TodeX_protocol) 和 `todex-beui`，应用会从源码编译这两者。`todex-beui` 存放界面所用的 beUI Pro 授权组件，是私有仓库：构建应用需要它的访问权限（或你自己的 beUI Pro 授权和组件副本）。`pnpm install` 会把 `todex-beui/node_modules` 链接到本应用的依赖（`scripts/link-beui.mjs`）。

```
parent/
  TodeX_native/
  TodeX_protocol/
  todex-beui/
```

```bash
pnpm install
npx expo start      # 在 Expo Go（SDK 58）或开发构建中打开
pnpm web            # 在浏览器中运行同一个应用（上面的截图即来自这里）
```

开发构建从 Metro 加载 JavaScript，运行速度比发行构建慢好几倍。要评估流畅度，请安装发行构建：

```bash
pnpm android:release        # 或 pnpm ios:release
EXPO_PUBLIC_PERF_PROBE=1 pnpm android:release   # 同时记录 [perf] JS 线程阻塞：adb logcat -s ReactNativeJS
```

用免费 Apple ID（Personal Team）签名到 iPhone 时，改用 `pnpm ios:personal`：Personal Team 没有 App Groups，而实时活动的小组件扩展需要它，所以这个命令会在没有它们的情况下预构建 `ios/`（也不带 `appleTeamId`，让 Expo 自己选团队并续签 7 天的描述文件）。它会改写已提交的 `ios/` 工程，不要提交这些改动，用 `git checkout -- ios && git clean -fd ios && npx pod-install` 还原。

检查：

```bash
pnpm test           # 会话逻辑与协议向量
pnpm typecheck
pnpm lint
pnpm verify         # 打包 iOS、Android 和 Web
pnpm e2e:android --build   # 在 Android Studio 的 Pixel 模拟器上端到端验证（docs/e2e-testing.md）
pnpm e2e:ios --build   # 在 Device Hub 的 iPhone、iPad 模拟器上端到端验证（docs/e2e-testing.md）
```

开发构建的首页有 **运行时诊断** 入口，会在设备上运行同样的协议检查。推送 `v*` 标签会在 GitHub 的运行器上构建 APK 和 IPA，并附到一个草稿发行版上（`.github/workflows/release.yml`）。

## 相关仓库

- [TodeX Desktop](https://github.com/youtonghy/TodeX_desktop)：桌面端应用
- [TodeX Web](https://github.com/youtonghy/TodeX_web)：官网与浏览器版工作台
- [TodeX Backend](https://github.com/youtonghy/TodeX_backend)：运行 Agent 的后端 `todex-agentd`
- [TodeX Container](https://github.com/youtonghy/TodeX_container)：内置后端和 Agent CLI 的 Docker 镜像
- [TodeX Protocol](https://github.com/youtonghy/TodeX_protocol)：共享的协议库
