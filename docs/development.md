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
