# 开发记录与验证 · 2026-12-17

## 本机构建

在 Windows x64 上使用 Rust 1.100.1、Tauri 2、Windows SDK 10.0.26100.0、MSVC 14.43 和 WebView2。桌面首版为未签名的单文件程序，不含安装器。运行时需要 WebView2。

当前工作目录的 `target/tooling` 内有本机专用的 Rust 环境，未修改系统 PATH。打开一个新的 PowerShell 会话，执行以下命令可复用现有缓存。

```powershell
Set-Location D:\Skydive\WinQ
. .\target\tooling\local-env.ps1
$env:CARGO_NET_OFFLINE = 'true'
.\scripts\check.ps1
```

本机工具和编译缓存都在被 Git 忽略的 `target` 下。清理整个 target 会一并移除本地工具链。其他机器请安装 Rust stable MSVC、rustfmt、Clippy、Visual Studio C++ 桌面开发工具、Windows SDK 和 WebView2，在开发者 PowerShell 中直接运行 `.\scripts\check.ps1`。首次下载依赖需联网。

### 分项操作

```powershell
cargo run --locked -- "点击 500 320；输入 羽令；按键 Enter"
cargo test --locked
cargo build --locked --release --manifest-path desktop/Cargo.toml --target-dir target
```

桌面构建产物为 `target\release\winq-desktop.exe`。通过检查后可将其复制到项目根目录命名为 `WinQ.exe`。命令行返回码 0 表示合法计划，2 表示整批拒绝。仅打开 ui/index.html 没有 Tauri 通信环境。

## v0.1.0 开发过程

1. 核对现有仓库，保留 WinQ 品牌与 MIT 许可。建立独立 Rust 核心和命令行，再用路径依赖接到桌面包。
2. 设计输入语法和错误返回机制，增加坐标、时间、批次大小、文本和按键限制的测试。
3. 实现画布选点、示例指令、步骤序列、异步结果失效和播放中止。
4. 处理本机编译环境。初次链接缺少 msvcrt.lib，改用现有 MSVC OneCore x64 库及 SDK 库路径。随后发现 excpt.h 缺失，从本机 Visual Studio 安装目录清单定位对应的微软 CRT 头文件包，按 SHA-256 校验后解包到本项目工具目录。未修改 Visual Studio 安装。
5. 打包前端资源，使用隐藏 WebView2 窗口运行 [smoke.js](../desktop/smoke.js)。该测试使用真实 Tauri IPC，命令行参数为 `--smoke`，正常完成返回 0，断言失败返回 1，内部超时返回 2。

## v0.1.0 检查结果

| 项目 | 首次交付结果 |
|---|---|
| 核心与桌面 Rust 格式 | 通过 |
| Rust 核心单元测试 | 6 项通过。覆盖组合指令、非法坐标、整批拒绝、数量与长度、等待边界、文本及按键 |
| 核心 Clippy | 全目标通过，警告按错误处理 |
| 命令行 | 示例输出点击、输入、按键共三步 |
| 桌面 Release 构建 | Windows x64 成功 |
| WebView2 集成冒烟测试 | 默认示例、第二步非法、等待时 Esc 中止、重新输入后播放、纯文本显示、完成与清空均通过 |

尚未实测多屏和高 DPI 下的视觉效果，也未在其他电脑验证运行时兼容性。此版本无真实桌面驱动和模型适配器，没有端到端自动化性能结论。

## v0.2.0 开发记录 · 只读感知

1. 保留核心指令语法和命令行行为，在桌面包中显式依赖 windows-sys 0.61.2，更新两个包的版本与锁文件。增加 sources、snapshot、forget 三个 IPC 命令。
2. 为窗口采样实现 GDI 位图、子进程和双层超时。初次测试发现隐藏的静态控件无法生成有效帧，完整内容模式也可能得到全黑画面。调整为屏幕外的非激活自建窗口，普通模式只对同一目标重试一次。常规运行不创建测试窗口。
3. 新增 WebView2 图片解码、画布比例校验、原点叠加与归一化坐标。首次集成测试在初始指令列表处失败，更换与宿主冲突的全局 IPC 名称后恢复。为后续回归增加分阶段错误返回码。
4. 将测试窗口移到主进程，采样助手走与正式版相同的跨进程读取和身份检查。冒烟模式仅提供固定测试窗口，不枚举用户桌面。每次更换来源清除旧图，取消时忽略迟到结果。
5. 在脚本中加入桌面包 Release Clippy 检查。修复定长像素切片告警。最终通过 Rust 格式、6 项核心单元测试、两个包的 Clippy、Windows x64 Release 构建和 20 项 WebView2 集成断言。

### 复现与排障

本节沿用页首的本机构建命令。项目根目录的 WinQ.exe 是验收后的副本，脚本生成新版后需要在关闭原窗口的情况下更新这个副本。分项检查可以直接运行：

```powershell
cargo clippy --locked --release --manifest-path desktop/Cargo.toml --target-dir target -- -D warnings
Copy-Item -LiteralPath target\release\winq-desktop.exe -Destination WinQ.exe
```

- 窗口列表为空时，先确认目标已还原、带标题且不是 WinQ 自身。
- 提示重新选择时，重新打开窗口列表。无论成功或失败，采样请求都会消费这次候选列表。
- 出现黑屏、超时或标题频繁变化时，改用离线图片。助手不需要管理员权限，也不应通过提权来重试。
- 详细协议、坐标示例和资源边界见[只读感知设计](observation.md)。尚未执行的实机测试独立列在[验收清单](verification.md)。

## v0.3.0 开发记录 · 隔离执行

**基线**　Git 版本 9494d51。保留原工作台、命令行和只读采样路径。

1. 新增 Rust Session，对每个窗口冻结一次完整计划，定义待审批、等待确认、完成、停止四个状态。将单调时钟作为校验依据，为到期、重复审批和等待中止编写测试。
2. 由桌面主进程创建独立 WebView，按动态窗口标签校验 IPC 来源。只有工作台能选择和采样外部窗口。执行页无法指定其他 HWND 或引用截图。
3. 实现 HTML 测试便签，输入、字段切换、保存和滚动会改变本页控件。复制缓冲区只存在于当前页面。每次批准前后比较目标状态，未观察到预期变化就中断。
4. 隐藏窗口集成测试最初在第 24 阶段失败，首个审批请求到达前会话已停止。仅记录历史焦点仍会出现初始化焦点变化。调整为隐藏测试窗口创建时不请求焦点，读取首个审批项后再启用失焦中止。所有实际批准和结果确认仍检查系统前台窗口。
5. 扩展检查脚本。Node.js 可用时运行 scripts/lab.test.cjs，无需 npm 安装。缺少 Node.js 时会告警并跳过这四项，不能据此声称前端单元测试已运行。
6. 首轮自动化覆盖 13 项 Rust 核心测试、4 项 Node.js 隔离前端测试、34 个桌面集成断言。可见窗口的逐步点击审批和真实多屏验收另列在[验收清单](verification.md)。

### 维护与排障

- 报错「请先关闭上一次的隔离测试窗口」时，关闭该窗口后再从工作台提交。已完成的测试也保留结果直到窗口关闭。
- 如果无可见变化导致停止，查看重复坐标、滚动边界、空字段或空复制缓冲区。不要自动重复上一次输入。
- 单独复查审批流程可运行 `node --test scripts/lab.test.cjs`。状态机见 [execution.rs](../src/execution.rs)，IPC 见 [lab.rs](../desktop/src/lab.rs)。
- 旧版开发记录中的测试数和退出码仅适用于相应历史版本。当前检查方式见[验收清单](verification.md)。

## v0.4.0 开发记录 · 本地目标规划

**基线**　Git 版本 dbb00b5。单轮规划作为可选功能加入工作台。离线模式和命令行都不要求安装 Ollama。

1. 将网络适配器和规划校验放进独立的 [planner](../planner/Cargo.toml) 包。桌面端引用规划器，规划器单向引用核心库，避免命令行引入桌面或 HTTP 依赖。同步三个包与锁文件至 0.4.0。
2. 将离线便签模板与 Ollama 响应统一为 steps 数组。模型请求仅面向固定回环地址。禁用代理、跳转和自动重试，限制请求并发、响应长度、超时与格式。额外验证外层为 JSON 对象，避免结构体反序列化接受数组形式。
3. 在工作台新增目标规划对话框，显示候选文本及替换提示。附图勾选仅适用于当次生成。目标改变、关闭、取消、静态帧版本不匹配或等待过期都会使候选失效。
4. 单独验证 HTTP 协议。测试服务只在临时回环端口监听，读取完整的请求体后模拟助手响应、307 跳转、断线、延迟和超大返回值。检查并行请求与取消，确保新请求不依赖旧请求的成功完成。
5. 将规划器格式检查、锁定版本测试和 Clippy 接入 scripts/check.ps1。扩展 WebView2 桌面测试，沿用自建测试窗口与合成图片，测试路径不会向本机推理服务发送数据。

### 分项验证

```powershell
cargo test --manifest-path planner/Cargo.toml --locked --target-dir target
cargo clippy --manifest-path planner/Cargo.toml --locked --release --all-targets --target-dir target -- -D warnings
.\scripts\check.ps1
```

本轮通过核心 Rust 13 项、规划器 Rust 8 项、Node.js 前端 4 项、桌面集成断言 46 个，以及格式检查、Clippy 和 Release 构建。Windows 桌面运行无需 Node.js。完整开发验证需要 Node.js，未安装时脚本会提示跳过前端单元测试。

### 后续维护

- 本次未探测到运行中的 Ollama 服务。没有下载模型或把真实截图交给模型。真实推理质量、延迟和本机模型兼容性见[待验收项](verification.md)。
- 增加新模型来源时，更新 [规划器实现](../planner/src/lib.rs) 的来源校验、协议适配、网络目的地约束和数据说明，再补充测试。不要把模型的原始响应直接传入隔离会话。
- 生成失败不修改编辑框。排查先区分本机端口、模型名、附图能力、JSON 格式和步骤校验。不要依靠打印原始用户请求或图片定位错误。

## OpenAI 兼容服务配置

本次构建以局域网兼容接口为默认规划来源，保留离线和 Ollama 选项。配置与传输边界见[模型接入](planner.md)。常规检查使用临时回环服务，不向配置的服务器发送请求。另有显式运行的连通性测试，使用固定的测试便签文字，不含图片或用户数据：

```powershell
cargo test --locked --manifest-path planner/Cargo.toml live_compatible -- --ignored --nocapture
```

本次实测连接超时，未收到 HTTP 响应。需检查客户端到目标网络的连通性、服务监听地址及端口。尚不能确认服务的认证、模型和结构化输出支持。

## v0.5.0 开发记录 · 语音与观察

以 9070f06 为基线。先复用静态采样子进程，引入有期限的观察会话和串行调度，再将 Windows 语音入口隔离到可取消的进程。自由听写在合成便签指令中出现同音错误，因此仅对离线示例收窄语法。保留模型服务的自由听写，暂不增加第二个决策模型。见[基准与复现步骤](live.md)。

开发验证还需 Node.js、Windows PowerShell、System.Speech 中文识别与中文语音合成。改动内嵌脚本后重新构建桌面包。运行 `.\scripts\check.ps1` 通过格式、Clippy、Release、核心 13 项、规划器 10 项、前端 9 项和隐藏桌面 56 个断言。仅使用自建测试窗口和合成音频。

默认跳过真实服务测试。另运行 `cargo test --locked --manifest-path planner/Cargo.toml live_compatible -- --ignored --nocapture`，连接 旧局域网地址时 TCP 超时（3 秒）。本轮未验证 qwen/qwen4-35b-a3b 的真实推理能力。后续见[验收清单](verification.md)。

## OpenAI 兼容服务外部配置

[配置加载器](../planner/src/config.rs)从可执行文件旁读取 [openai.json](../openai.json)，不依赖启动时的工作目录。运行 scripts/check.ps1 会把项目根配置复制到 target/release 进行桌面测试。若直接 cargo build，请手动将配置与可执行文件一起部署。规划器单元测试和显式联网测试读取项目根配置。

新地址的本机模拟请求测试通过，覆盖 POST 路径、模型和生成参数。真实局域网请求在连接阶段超时，尚未收到 HTTP 响应。

## v0.6.0 · 视觉规划与执行复核

首次真实文字测试出现多余正文。调整系统提示，要求只写用户指定的内容，并用最终预计保存内容作为验收条件。规划器新增固定蓝色 JPEG 测试，测试不读取当前桌面。以下命令会向 openai.json 指定的服务提交两次合成请求。

```powershell
cargo test --locked --manifest-path planner/Cargo.toml --target-dir target live_ -- --ignored --nocapture --test-threads=1
```

在 192.168.3.236:1234 使用 qwen/qwen4-35b-a3b，两项测试共 7.06 秒。标题用例返回「点击 500 250、输入 WinQ 测试、按键 Enter」，图片用例对应「输入 蓝色」。仅代表本轮两个样本。新增预测与复核机制见[架构决策](architecture.md)和[执行协议](execution.md)。

## v0.7.0 · 预检与附图生命周期

将候选预测扩展至工作台，区分语法错误和便签执行错误。桌面宿主在创建窗口前独立预检。附图改为勾选时生成，预览与提交复用同一份数据。工作台在画面变化后提醒确认现有坐标。边界和复现示例见[预检与复核](review.md)。

运行 scripts/check.ps1 通过格式、Clippy、Release、核心 18 项、规划器 11 项、前端 11 项和隐藏桌面 61 个阶段。另按上一节命令运行真实局域网测试，文字和纯色 JPEG 两项共 5.25 秒，均返回预期的三步计划。两次运行不能作为性能对比。未使用真人麦克风、真实业务窗口或系统输入注入，实际前台审批仍需人工验收。

## v0.8.0 · 2026-12-18 · 局部附图与空间文字测试

选择范围与坐标计算见[架构设计](architecture.md)，操作步骤见[预检与复核](review.md)。复用 v0.6.0 的 live_ 命令，现在发送三项固定请求。新增[合成样本](../planner/src/digits.jpg.b64)为 720 × 320 JPEG，左侧红字 4821，右侧蓝字 7359。要求先填右侧数字到标题，再填左侧数字到正文。真实 Qwen 模型返回五步，预计保存「7359 · 4821」。三项共 9.96 秒。此项通过 Rust 规划器发送完整合成图片，实际裁剪另由 WebView 测试覆盖。

scripts/check.ps1 通过格式、Clippy、18 项核心测试、11 项规划器测试、15 项前端测试、Release 构建与 65 个桌面阶段。红蓝拼图右半 JPEG 解码为 40 × 160，逐像素核对蓝色且原图红色区域保留。反向选区解码为 40 × 80。100%、125%、150%、200% 缩放及负坐标基于模拟几何数据。未使用真人麦克风、物理混合 DPI 屏幕或第三方业务窗口。

## v0.9.0 · 2026-12-18 · 只读 Windows UI Automation

桌面包直接使用 windows 0.62.2 的 COM、Accessibility 功能和 serde_json，核心库和规划器未新增依赖。按页首命令构建，运行时无需安装额外的脚本服务。界面入口和数据契约见[控件定位](controls.md)。

第一次桌面检查停在阶段 70，原有离屏测试窗只有 STATIC 容器。补入原生 BUTTON 和带密码样式的 EDIT 后，搜索「确认 按钮」命中一项，密码框未出现在结果中。后续检查还验证编号不可复用、追加移动不触发预演、移除画面清空控件信息。新增前端测试覆盖取消后迟到响应和越界数据。

验证通过 Rust 18 项核心、11 项规划器、20 项 Node.js 和 70 个桌面阶段，格式、Clippy 与 Release 构建通过。本轮未调用局域网模型。桌面测试只使用自建窗口及合成数据。第三方应用、实际多屏和真人语音仍待验证。

## v0.10.0 · 2026-12-18 · 自然语言定位和刷新

复用规划器的 HTTP 传输和单请求取消逻辑，新增独立定位响应契约、发送预览和同一窗口刷新。原一次性选择仍由 controls 消费。refresh_controls 仅允许重新检查最近成功识别的目标。见[定位设计](locate.md)。

scripts/check.ps1 通过格式、Clippy、Release、18 项核心测试、13 项规划器测试、76 个桌面阶段。补充异步定位与重名测试后，Node.js 共 24 项通过。隐藏 WebView 使用自建窗口验证重新识别，模型发送在冒烟模式中被阻断。

按 v0.6.0 所列 live_ 命令显式测试配置的 Qwen 服务。四项合成请求共 12.05 秒。定位请求仅提供「放弃」「保存」「取消」三个模拟按钮，目标「保留当前文档的修改」得到编号 2。原文字、蓝色 JPEG、双数字图片用例通过。未向模型提交真实业务窗口数据。尚未验证第三方动态窗口和实际多屏布局。
