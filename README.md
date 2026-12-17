# WinQ
WinQ (Wingcue) = Wing（翅膀）+ Cue（指令、提示） 羽令 —— 你的桌面，随令而动。

## v0.1.0 · 本地指令预演

Windows 桌面原型。Rust 解析中文指令，Tauri 2 与 WebView2 在模拟画布中播放动作。无需密钥或模型。应用没有采屏、录音、读写剪贴板或向其他窗口派发输入的代码。

本机构建完成后双击根目录的 `WinQ.exe`。从 Git 新检出时请参阅[构建与验证](docs/development.md)。

1. 选择「搜索示例」，或输入 `点击 500 320；输入 羽令；等待 500；按键 Enter`。
2. 在右侧核对动作序列。点击模拟画布可以追加一个坐标。
3. 点击「开始预演」或按 Ctrl + Enter。播放时按 Esc 或点击「停止」。快捷键只对当前窗口生效。

[文档目录](docs/README.md) · [架构设计](docs/architecture.md) · [开发记录](docs/development.md) · [后续计划](docs/roadmap.md) · [MIT](LICENSE)
