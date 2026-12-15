# iOS / iPadOS 端到端验证

`pnpm e2e:ios` 在 Device Hub（Xcode 27 起代替 Simulator.app）的模拟器上跑 Release 构建，像用户一样点击、输入、旋转、折叠，再从无障碍树、截图和后端磁盘上核对结果。脚本在 `scripts/e2e/`。

每种设备用一台专用模拟器（`TodeX E2E iPhone` / `iPad` / `iPhone Duo`，第一次运行时创建，之后在 Device Hub 的列表里），每次运行先抹掉。后端是 `scripts/demo-backend.mjs` 的一次性 `todex-agentd`，代理是夹具，不消耗账号额度；其他模拟器、已有后端和代理账号都不受影响。

## 准备

- Xcode 27 或更高版本，装好 iOS 运行时。Xcode 更新后先打开一次（或运行 `sudo xcodebuild -runFirstLaunch`），否则不能构建。
- [AXe](https://github.com/cameroncooke/AXe)：`brew install cameroncooke/axe/axe`。`devicectl` 负责旋转、外观和打开链接，`simctl` 负责安装和截图，点击、按键、无障碍树和铰链由 AXe 完成。
- 同级目录的 `../TodeX_backend` 有调试构建（`cargo build`），`../TodeX_protocol`、`../todex-beui` 已检出，`pnpm install` 已运行。

## 运行

```sh
pnpm e2e:ios --build                        # 构建后在 iPhone 和 iPad 上跑全部流程
pnpm e2e:ios --device ipad --only split     # 只跑名字含 split 的流程（配对总会先跑）
pnpm e2e:ios --device all --locale zh-CN    # 加上 iPhone Duo，用中文界面
pnpm e2e:ios --show --video                 # 打开 Device Hub 看着跑，并录像
pnpm e2e:ios --list
```

不加 `--build` 时用上次构建的包；`--app` 指定别的 Release 模拟器包（要 ad-hoc 签名，否则读不到钥匙串）。`--keep` 让模拟器和后端留着，便于手动接着看。

退出码：0 全部通过，1 有流程失败，2 没能运行（缺工具、构建失败、参数错误）。结果在 `/tmp/todex-e2e/runs/<时间>/`（`TODEX_E2E_DIR` 可改根目录）：`junit.xml` 给 CI，`summary.json` 给脚本，每个流程一个目录放截图和 App 日志；失败时另有 `failure.png`、`failure-tree.jsonl`（当时的无障碍树）和 `backend.log`。

## 写一个流程

在 `flows/` 里导出 `{ name, title, devices?, run(app) }`，并加进 `flows/index.mjs`。每个流程从重新启动的 App 开始，不依赖别的流程。

- 文案用 `app.t('键')` 取，和 App 同一份 `src/i18n/messages`，换语言不用改流程。
- 定位器是无障碍标签，或 `{ label, value, type, id, where, first, anywhere }`。点击要求恰好一个匹配；iPad 上列表和详情常有同名控件，用 `where: app.inList` / `app.inDetail` 区分。
- 等结果用 `ui.see` / `ui.gone`，不要写固定的等待。输入用 `app.fill`，它会核对输入框收下了全文。
- 夹具代理按提示词行事：`PERMISSION` 请求批准，`HANG` 一直运行，`FAIL …` 失败，其余给一段固定的 Markdown 回复。

## 范围和已知限制

- 只跑模拟器。真机要签名、AXe 也驱动不了，推送、相机和性能仍要在真机上看。
- 一台 Mac 上同时只跑一次：两次运行会用同一批模拟器。
- 流程绕开了几个已知的 App 问题，修好后可以去掉对应代码：启动后约 2.5 秒的键盘预加载会抢走输入焦点（`lib/app.mjs` 的 `KEYBOARD_PRELOADED_MS`）；底部面板在无障碍树里是一整块，选项按位置点（`pickInSheet`）；切换语言后已渲染的文案要重启才更新（`settings-language`）；设置页键盘弹出时打开的面板会被键盘挡住（同上）。
