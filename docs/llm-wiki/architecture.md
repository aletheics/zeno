# 桌面应用架构

Zeno 使用 Electron 桌面壳，沿进程边界组织代码。

```text
React Renderer → Preload API → Electron Main → utilityProcess Agent Host → pi SDK
```

## 模块职责

- `apps/desktop/src/renderer/` 承载 React 界面、交互和桌面状态。
- `apps/desktop/src/preload/index.ts` 组合 `preload/api/` 中的领域 API，并将类型化接口暴露为 `window.zeno`。领域桥接负责 IPC 调用和事件订阅。
- `apps/desktop/src/main/` 管理桌面生命周期、窗口、持久化偏好与 Agent Host 进程。
- `main/desktop-prefs.ts` 负责桌面偏好的读取、写入、规范化和工作区路径记录。
- `main/workspace/git-workspace.ts` 管理工作区文件搜索、Git 分支、工作树及其桌面偏好。
- `apps/desktop/src/agent-host/` 接收主进程命令，通过 `@zeno/agent-runtime` 调用公开的 pi SDK，并返回事件。
- `packages/contracts/` 定义跨进程协议和桌面 API，`packages/agent-runtime/` 封装 pi 运行时行为。

## 边界

- Renderer 不使用 Node API，桌面能力通过 Preload 暴露的接口调用。
- Main 负责进程生命周期和桌面集成，pi 工具与扩展由 Agent Host 执行。
- `userData` 保存桌面偏好。pi 配置由 pi 管理，初始 pi home 不写入 Zeno 配置。
- `utilityProcess` 用于崩溃隔离。
