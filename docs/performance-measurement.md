# 性能测量说明

会话打开和冷启动的数字只在 release 构建上测，并用 `EXPO_PUBLIC_PERF_PROBE=1` 打开探针（`src/dev/jsBlockProbe.ts`）。

## 构建

- Android：从要测的提交 `git archive` 出 native 和 protocol 两份源码，放成相邻目录，`expo prebuild --platform android` 后 `./gradlew :app:assembleRelease`。记录两个提交和 APK 的 SHA-256。
- iOS：`xcodebuild -configuration Release` 时加 `CODE_SIGN_IDENTITY=-` 做 ad-hoc 签名。完全不签名（`CODE_SIGNING_ALLOWED=NO`）的包在模拟器上读不到钥匙串，后端档案加载失败，应用会显示为没有后端。记录 `main.jsbundle` 的 SHA-256。

旧包和新包在同一天、宿主空闲（load average 低于 4，没有编译）时连着测，覆盖安装以保留配对数据。

## 脚本

`scripts/perf/ios_bench.py` 和 `scripts/perf/android_bench.py` 对已安装的包测：冷启动 4 次（含各链路打开时间）；缓存关时 A 短会话、B 弱网 48 轮、设备组 96 轮各 5 次（iOS 另测 E 代码块，96 轮会话打开后滑动三次）；C 缓存关时的新进程首次与同进程再开各 5 次；C 缓存命中 5 次。iOS 另测中继 96 轮会话缓存命中并滑动 5 次。每个窗口的 `[perf]` 行和汇总写到输出目录。

```sh
TODEX_PERF_IOS_UDID=<模拟器> TODEX_PERF_DIRECT_SCENARIOS=<直连后端的 scenarios.json> \
TODEX_PERF_MESH_SCENARIOS=<设备组的 scenarios.json> TODEX_PERF_WEAK_FLAG=<限速代理的标志文件> \
  python3 -I scripts/perf/ios_bench.py new <输出目录>
TODEX_PERF_ANDROID_SERIAL=<设备> TODEX_PERF_WEAK_FLAG=<限速代理的标志文件> \
  python3 -I scripts/perf/android_bench.py new <输出目录>
```

两个脚本都假定模拟器已配对一个直连后端（`iOS-PERF-Direct` / `PERF-Direct`）和含 `Perf Mesh A`、`Perf Mesh B` 的设备组，会话由测试夹具生成；直连后端前面有一个只听回环地址的限速代理，标志文件存在时每个方向加 60 ms 延迟、每条 TCP 流限 4 Mbit/s。夹具、代理和配对材料不进仓库。Android 模拟器要保持亮屏（`adb shell svc power stayon true`），否则应用在后台、探针不输出。

`TODEX_PERF_ONLY`（逗号分隔：`start`、`A`、`B-weak`、`M`、`C-cold`、`C-warm`）让 Android 脚本只跑其中几部分，便于两个包交替测同一场景。

冷启动另有两个脚本，都要 `TODEX_PERF_IOS_UDID`：

- `scripts/perf/startup_ab.py <输出目录> <旧.app> <新.app> [轮数]`：交替安装两个包，每轮丢掉安装后的第一次启动、记第二次，记录最大缺口、各链路打开时间、第一帧到列表显示的时间和当时的负载。宿主不空闲时用它比较。
- `scripts/perf/startup_trace.py <输出目录> [次数]`：先开 Instruments 的 Time Profiler（全进程、9 秒）再启动应用，按探针报出的每个 100 ms 以上的块切时间窗，把应用的采样按线程和调用栈类别（解释执行、GC、模块加载、Fabric、Yoga、文字布局、视图挂载、同步原生调用和几个原生模块）计数。Hermes 字节码没有 JS 函数名，具体是哪段 JS 要结合探针标记看。

## 口径

- 每组区分新进程首次和同进程再开；同进程再开能复用密钥和解析结果，不能和新进程首次合并。
- 探针的缺口是 20 ms 定时器被推迟的时间。几条链路同时打开时，许多短任务连在一起也会推迟它，所以缺口不一定是单个长任务。
- iOS 新架构下 JS 定时器由主线程驱动：主线程被占住时，JS 线程空闲也会记成缺口。缺口里没有探针标记时，先用 `startup_trace.py` 看是哪条线程在忙。
- 模拟器会低估纯 JavaScript 密码学在手机上的耗时，结论要在真机上复核。
