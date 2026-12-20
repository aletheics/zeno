# Phase 1：源码审计与架构映射

日期：2026-12-20

目标：把 Zeno 改造成 **Manager-driven Multi-Agent Software Development** 桌面应用。保留 Zeno 现有 Pi SDK 集成与工程栈，以 Orca（`references/orca-main`，MIT）为复用参考，分阶段迁移。本文件是 Phase 1 的只读审计产出，不含代码修改。

> 约定：以下 Orca 路径相对 `references/orca-main/`，Zeno 路径相对仓库根目录。所有引用的 Orca 文件均已核对存在。

---

## 1. Zeno 现状架构

### 1.1 进程拓扑与 IPC

```text
React Renderer → Preload (contextBridge) → Electron Main (index.ts, 5753 行)
                                          └─ HostSupervisor ─→ utilityProcess Agent Host (agent-host/index.ts)
                                                                 └─ packages/agent-runtime createPixRuntime()
                                                                    └─ @earendil-works/pi-coding-agent SDK
```

- 入口：`apps/desktop/src/main/index.ts`；preload `apps/desktop/src/preload/index.ts`；host `apps/desktop/src/agent-host/index.ts`（bootstrap 动态 import `agent-host-app.mjs`）。
- 契约：`packages/contracts/src/index.ts`
  - `IPC_PROTOCOL_VERSION = 1`（严格相等，无协商）。
  - `HostCommand`（约 52 个变体，带 `requestId`）与 `HostEvent`（约 32 个变体）；穷举校验器 `isHostCommand` / `isHostEvent`。
  - `RuntimeEvent` 联合类型：`agent.started/settled`、`user.message`、`message.delta/completed/failed`、`thinking.delta`、`tool.started/completed`、`shell.completed`、`compaction.*`、`retry.*`、`custom.message/entry`、`queue.updated`。
  - `ZenoDesktopApi` 是暴露给 renderer 的完整类型面。
- `HostSupervisor`（`main/index.ts:2318`）
  - 一个前台 `#host` + `#parked: Map<sessionKey, ParkedHost>`。park 只是从 UI 前景摘下，进程继续运行；busy 永不驱逐，idle 上限 `MAX_PARKED_HOSTS = 5`、TTL 10 分钟（`main/host-park-policy.ts`）。
  - 请求关联：`#pending: Map<requestId, PendingWaiter>`；超时策略 `hostCommandTimeoutMs`（`agent.prompt` 无超时、`agent.abort` 20s、默认 15s 等）。
  - 事件序号：host 内 `sequence`，`runtime.event` 带 `runtimeId + sequence`；main 发现 gap 时异步拉 `snapshot`。
  - 宿主异常退出：`#onHostProcessExit` 清理状态、保留 `#sessionFile`、拒绝 pending、发 `host.crashed`；下次 `start` 重开同一 session 并标记 `host.restarted`。
  - 没有自动重启循环 / 崩溃熔断；`abort()` 超时后 `#recycleAfterAbortTimeout` 杀进程重开。
- 宿主进程：`utilityProcess.fork`（`HostSupervisor.#spawnWithEnv`，`host-spawn.ts` 解析 `app.asar.unpacked` 入口并清理 `ELECTRON_RUN_AS_NODE`）。一个 utilityProcess 只跑一个 pi runtime/session（`createPixRuntime` 创建一个 `AgentSessionRuntime`）。
- 平台并发：技术上可同时存在多个活着的后台 worker（parked 且 busy），但没有按任务寻址的 worker 池 API；后台宿主不接收 `extensionUi.request`（`main/index.ts:4102-4105`），只转发部分事件（`host-park-policy.ts:93-109`）。

### 1.2 Session 生命周期与持久化

- Session 创建/resume：`host.start` → `createPixRuntime`（`packages/agent-runtime/src/index.ts:1489`），支持 `sessionFile` / `resumeRecent` / `persistSession` / `inMemory` 四种 `SessionManager` 选择；session 目录解析在 `session-dir.ts:45-63`。
- 历史投影：`projectHistoryFromSessionManager` / `projectSessionHistory`（`agent-runtime/src/index.ts:494-780`），只在打开/切换时返回当前 session 的历史。session JSONL 归 pi 所有，Zeno 不直接写。
- 删除 session 文件：`main/session-files.ts` `resolveSessionFileForDelete`（realpath + relative containment + `.jsonl` + 常规文件）。
- 持久化现状：无数据库。
  - `userData/zeno-desktop.json`：`DesktopPrefs`（recentWorkspaces、窗口、缩放、worktree/git 偏好、proxy、piSdk、bundledRuntimes、pet）。
  - `userData/theme-library/index.json`（`STORAGE_VERSION = 1`）。
  - pi 侧：`<agentDir>/sessions/*.jsonl`、`settings.json`、`models.json`、`auth.json`、`mcp.json`、project trust。
  - renderer localStorage：locale、theme、sidebar、drafts、project/thread prefs 等纯 UI 偏好。

### 1.3 已有 Workspace / Git / Worktree / Terminal

- Git：`main/git-ops.ts` `runGit`（`execFile`，无 shell）、`gitStatus`（porcelain、ahead/behind、numstat）。`main/index.ts` 内：`readGitContext`（:418）、`listGitBranches`（:573）、`checkoutGitBranch`（:614）、`createGitBranch`（:635）、`generateCommitMessage`（:1062）、`gitCommit`（:1108）、`gitPull`（:1119）、`gitPush`（:1130）、`openCreatePullRequest`（:1145，只打开浏览器 URL，无 PR API）。无 per-file diff IPC。
- Worktree：`listGitWorktrees`（:647）、`isLinkedWorktreeDirectory`（:683）、`listAllManagedWorktrees`（:703）、`getWorktreePrefsView/setWorktreePrefs`（:846/:866）、`pruneManagedWorktrees`（:946）、`createGitWorktree`（:987，总是 `git worktree add -b <prefixed> <target> [startPoint]`）、`removeGitWorktree`（:1018，拒绝主 worktree，`--force`，不删分支）。默认根目录 `Documents/Zeno/worktrees/<repo>`。创建失败无显式回滚，无任务/会话绑定，无集成/合并流程。
- 搜索：`searchWorkspacePaths`（`git ls-files -z` 或限深目录遍历）。
- Terminal：`main/pi-tui-pty.ts` `PiTuiPtyController`（一个 live PTY + 最多 4 个 parked，node-pty），`main/pi-tui-session.ts` `PiTuiExclusiveGuard` 单所有者。只是当前 session 的 `pi --session <file>` TUI，没有通用 shell 终端/多标签。
- 文件访问：无文件树/编辑器/读文件 IPC；`workspace:open-file` 交给系统打开；附件预览 `workspace:read-attachment-preview` 有临时目录/workspace 限制。

### 1.4 安全现状

- 窗口：main 与 pet 均 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`；`will-navigate` 和 `setWindowOpenHandler` 有白名单（`external-url.ts` 仅 `http/https/mailto`）。
- IPC：164 个 `ipcMain.handle`，全部 `zeno:<domain>:<action>`，1:1 映射到 preload。`assertTrustedSender`（`main/index.ts:1282-1290`）只用在 33 个调用点（21 个 pet + 12 个敏感操作）；`agent.prompt`、`host.start`、git/worktree 变更、`settings:patch`、`extension-ui:respond` 等未校验。
- 路径：session 删除/附件/主题壁纸有 containment；git 只用 `execFile` 参数；`workspace:git-*` 的 `cwd` 只检查 `existsSync`。

### 1.5 渲染层现状

- 入口：`apps/desktop/src/renderer/main.tsx`（4534 行，`App()` 内含全部视图三元分支）；`store/shell-store.ts`（zustand，979 行）；无路由，视图由 `ShellView = "thread" | "projects" | "packages" | "resources" | "settings"` 切换。
- 单前景 session 模型：`snapshot/history/liveStream` 只有一份；后台 session 仅有 `backgroundLiveStreams` + markers。
- Chat 栈已完整：`SessionTimelineContent` / `TimelineRow` / `TimelineProcessBlock` / `MarkdownContent` / `ContentCodeBlock` / `Composer` / `ComposerQueueCard` / `ExtensionUiHost` / `ConversationMinimap`；timeline 模型 `lib/timeline.ts`，流式合并 `lib/live-stream.ts`，事件环 `lib/host-events.ts`。
- UI 基元：`components/ui/`（button/badge/bubble/message/message-scroller/alert-dialog/dialog/command/dropdown-menu/collapsible/popover/select/tabs/tooltip/field/input/textarea/label/switch/separator/scroll-area/menu-item/attachment/marker），Tailwind v4 tokens 在 `styles.css`。
- i18n：`lib/i18n.ts` `t(locale, key, vars)`，`zh` 为键源（`lib/locales/zh.ts`），`en.ts` 锁步；规则见 `docs/llm-wiki/i18n.md`。
- 主题：`lib/theme.ts`、`lib/theme-packs.ts`（theme skin、自定义 CSS）；pet 独立窗口 `pet-main.tsx` / `components/pet/*`。
- 生产环境无 ErrorBoundary（仅 demo 有 `DemoErrorBoundary`）。
- 测试：69 个 renderer 单测/组件测试 + 24 个后端测试 + 7 个 Playwright e2e（`apps/desktop/e2e/`，含 `FakeOpenAiServer` 隔离环境）。

### 1.6 关键短板（对目标产品）

1. 无 Manager/Planner、无 Task/TaskPlan/Agent/Run/Handoff/Review/Approval 实体，无持久化任务状态机，无调度器与并发限制，无重试/超时/恢复。
2. `HostSupervisor` 是"前景会话 + 预热 park"模型，不是可寻址的 worker 池：不能按任务创建/列出/控制后台 worker，后台事件不完整，后台审批请求被丢弃。
3. 无 per-task worktree 绑定、失败回滚、集成合并、冲突处理；worktree 与分支生命周期未与任务关联。
4. 无质量门（test/lint/typecheck/build 运行器与结果模型），无独立 Reviewer，无 diff IPC 与 Review 实体，无审批流（仅 extension UI 对话框 + project trust + 粗粒度 access mode）。
5. UI 只有单 session 聊天 + 项目/包/资源/设置页；缺 Home、Manager、Tasks、Agents、Workspace（文件树/编辑器/通用终端/Diff/测试）、Reviews。
6. 无 IPC sender 统一校验；主进程单文件 5753 行。

---

## 2. Orca 可复用资产盘点

### 2.1 直接复用 / 适配（适合 Zeno）

| 领域                          | Orca 文件与符号                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 说明                                                                                                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 宿主崩溃熔断                  | `src/main/utility-worker-host/utility-worker-host-crash-loop.ts` `UtilityWorkerHostCrashLoop`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 滑动窗口计数，达到上限 latch paused，显式 `retry()` 才恢复                                                                                                                                                         |
| 回压预算                      | `src/main/utility-worker-host/utility-worker-relay-budget.ts` `UtilityWorkerRelayBudget`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | main 未消费回复字节预算、按 worker 限额、60s 过期、首条消息直通                                                                                                                                                    |
| 超大事件                      | `src/main/jsonl-rpc/peer-limits.ts` `resolveJsonlRpcPeerOptions`；`peer-oversized-record.ts` `settleOversizedJsonlRecord`；`src/main/pi/rpc/rpc-protocol.ts:84` `piRpcSkippedEvent`                                                                                                                                                                                                                                                                                                                                                                                                                          | 超大 payload 不打断流，保留前缀闭合生命周期                                                                                                                                                                        |
| IPC 可信来源                  | `src/main/ipc/renderer-requests/main-renderer-sender-trust.ts` `isFullTrustRendererSender`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 只信任已注册 full-trust 窗口；packaged 不信任任意 `file://`                                                                                                                                                        |
| 惰性 IPC 分组                 | `src/main/ipc/lazy-ipc-handle-group.ts` `registerLazyIpcHandleGroup`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 通道先注册、首次调用才 import 实现                                                                                                                                                                                 |
| 单飞文件对话框                | `src/main/ipc/dialogs/single-flight-open-dialog.ts` `showSingleFlightOpenDialog`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 防止连点弹出一串 OS 对话框                                                                                                                                                                                         |
| 路径 containment              | `src/main/filesystem/local-file-io/filesystem-path-containment.ts` `isDescendantOrEqual` 等；`src/main/ipc/filesystem/access/filesystem-auth.ts` `resolveAuthorizedPath`；`src/main/ipc/worktrees/paths/worktree-logic.ts` `computeWorktreePath` / `ensurePathWithinWorkspace`                                                                                                                                                                                                                                                                                                                               | realpath + relative containment、symlink 祖先检查、worktree 根边界                                                                                                                                                 |
| Worktree 创建/回滚            | `src/main/git/worktrees/creation/worktree-add.ts` `addWorktree`；`worktree-operation-options.ts` `AddWorktreeOptions`；`worktree-preparation-discard.ts` `discardPreparedWorktree`；`src/main/ipc/worktrees/creation/worktree-branch-name.ts` `computeBranchName`；`worktree-name-sanitization.ts` `sanitizeWorktreeName`                                                                                                                                                                                                                                                                                    | 新分支/已有分支、base 固定、失败清理、名字安全化                                                                                                                                                                   |
| Worktree 移除安全             | `src/main/git/worktrees/removal/worktree-removal.ts` `removeWorktree`；`worktree-removal-preflight.ts` `assertWorktreeCleanForRemoval`；`src/main/workspaces/removal/worktree-removal-safety.ts` `isDangerousWorktreeRemovalPath` / `assertRegisteredCheckoutUnchanged` / `assertWorktreeDoesNotContainRegisteredWorktree`                                                                                                                                                                                                                                                                                   | 脏树拒绝、危险根防护、嵌套防护                                                                                                                                                                                     |
| Git 读/改                     | `src/main/git/source-control/status/status-read.ts` `getStatus`；`diffs/file-diff.ts` `getDiff`；`mutations/staging.ts` `stageFile` / `bulkStageFiles` / `resolveConflict`；`mutations/commit-changes.ts` `commitChanges`                                                                                                                                                                                                                                                                                                                                                                                    | 状态、单文件 diff、暂存/冲突/提交                                                                                                                                                                                  |
| 命令运行器                    | `src/main/workspace-hooks/hooks.ts` `loadHooks` / `runHook`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 超时、后代进程终止、非交互 git env —— 可作质量门/命令执行基础                                                                                                                                                      |
| SQLite 与迁移模式             | `src/main/sqlite/sync-database.ts` `SyncDatabase`；`src/main/persistence/profile-state/database/profile-state-database.ts` 版本化 schema                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `node:sqlite` 同步封装、版本表、幂等 DDL；本机 Node 24 已验证 `node:sqlite` 可用                                                                                                                                   |
| Pi 回合状态机（概念适配）     | `src/main/pi/rpc/rpc-turns.ts` `PiRpcTurns`；`prompts/rpc-prompt-delivery.ts` `PiRpcPromptDelivery`；`rpc-idle-check.ts` `PiRpcIdleCheck`；`rpc-exit-classification.ts` `piExitFailure`；`rpc-extension-dialogs.ts` `piRpcDialogPresentation`；`rpc-protocol.ts` `piRpcIdle`                                                                                                                                                                                                                                                                                                                                 | admitted/delivered/settled/failed 区分、steer/followUp、空闲确认、退出分类、对话框展示映射；Zeno 用 SDK，需适配到 `RuntimeEvent`/`ExtensionUiRequest`                                                              |
| Provider 适配接口（形状参考） | `src/main/native-chat/agent-session-wire/providers/structured-agent-session-adapter.ts` `StructuredAgentSessionAdapter`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 只借接口边界（acquire/open/dispatch/cancel/close/answerPrompt + capabilities），不移植其 host/fence/journal 权威层                                                                                                 |
| 事件投影模型（参考）          | `src/main/native-chat/agent-session-timeline/provider-timeline-event.ts` `ProviderTimelineEvent`；`provider-timeline-assembler.ts` `createProviderTimelineAssembler`                                                                                                                                                                                                                                                                                                                                                                                                                                         | 归一化事件 → 行写入的 reducer 思路；不移植 journal 耦合                                                                                                                                                            |
| 编排领域模型                  | `src/main/runtime/orchestration/db/orchestration-records.ts` `MESSAGE_TYPES` / `TaskStatus` / `WorkerDispatchRow` / `DispatchContextRow`；`db/tasks/task-store.ts` `createTask` / `promoteReadyTasks`；`db/tasks/task-status-transition.ts` `updateTaskStatus`；`coordinator/coordinator.ts` `Coordinator`（`maxConcurrent`、`dispatchReadyTasks`、`evaluateDagConvergence`）；`coordinator/dispatch/coordinator-task-dispatch.ts` `dispatchTaskToWorker`；`workers/launch/worker-dispatch-preamble.ts` `buildDispatchPreamble`；`workers/lifecycle/lifecycle-reconciliation.ts` `reconcileLifecycleMessage` | 借 Task/DAG/dispatch fence/mailbox/收敛语义。注意 Orca 的 Coordinator 是轮询式简单调度器，`decompose()` 不做规划，规划靠外部 agent 调 CLI，无独立 Planner/Reviewer —— Zeno 需自己补 Manager/Planner 与确定性编排层 |
| 审批/问题卡（UI）             | `src/renderer/src/components/native-chat/prompts/NativeChatApprovalCard.tsx`、`NativeChatQuestionCard.tsx`、`worker-approvals/NativeChatWorkerApprovals.tsx`；`src/shared/orchestration/approvals/worker-approval-payload.ts` `WorkerApprovalPayloadSchema`                                                                                                                                                                                                                                                                                                                                                  | 审批卡/问题卡/worker 审批栈；适配 Zeno i18n/store                                                                                                                                                                  |
| ErrorBoundary / 懒加载        | `src/renderer/src/components/error-boundaries/RecoverableRenderErrorBoundary.tsx`；`src/renderer/src/app-shell/startup/lazy-with-retry.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `resetKey` 复位、lazy chunk 失败重试                                                                                                                                                                               |
| Store 订阅                    | `src/renderer/src/store/use-app-store-keys.ts`（`useAppStoreKey` / `useAppStoreFields` / `useAppStoreEntry`）；`store/keyed-subscriptions/record-entry-subscriptions.ts`；`store/shallow.ts`                                                                                                                                                                                                                                                                                                                                                                                                                 | 按 key / 按 ID 订阅，适配 zustand shell-store                                                                                                                                                                      |
| 设计令牌与规范                | `src/renderer/src/assets/main.css`（`--chat-*`、surface、status、layout、`text-2xs/3xs/chat-code`）；`docs/STYLEGUIDE.md`；`docs/styleguide/*.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 移植 token 组与聊天排版规则到 `styles.css`                                                                                                                                                                         |
| UI 基元                       | `src/renderer/src/components/ui/*`（`sonner`、`toast`、`progress`、`sheet`、`context-menu`、`checkbox`、`radio-group`、`card`、`accordion`、`toggle-group`、`slider`、`LoadingSpinner`、`DelayedLoadingStatus`、`ShortcutKeyCombo`、`virtualized-list`、`hover-card`、`button-group`、`security-surface` 等）                                                                                                                                                                                                                                                                                                | 与 Zeno 现有 shadcn 风格一致，可直接复用/改名                                                                                                                                                                      |
| 窗口导航安全                  | `src/main/window/security/privileged-window-navigation.ts` `installPrivilegedWindowNavigationPolicy`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 与 Zeno 现有逻辑合并                                                                                                                                                                                               |
| Shell / 布局                  | `src/renderer/src/app-shell/AppWorkspaceShell.tsx`；`components/app-rail/AppRail.tsx`；`components/tab-group/TabGroupSplitLayout.tsx` / `TabGroupSplitNodeTree.tsx` / `TabGroupPanel.tsx`；`components/tab-bar/TabBar.tsx`；`components/tab-group/retained-pane/RetainedPaneHost.tsx`；`components/right-sidebar/RightSidebar.tsx` / `right-sidebar-panel-content.tsx`；`components/status-bar/StatusBar.tsx`                                                                                                                                                                                                | 多页壳、rail、标签/分屏、保留挂载、右侧栏                                                                                                                                                                          |
| 看板 / 列表 UI                | `components/dashboard/board/AgentKanbanBoard.tsx`、`AgentKanbanCard.tsx`；`components/sidebar/workspace-board/surface/WorkspaceKanbanDrawer.tsx`；`components/activity/inbox/ActivityInbox.tsx`；`components/activity/sidebar/SidebarAgentsList.tsx`                                                                                                                                                                                                                                                                                                                                                         | Home/Tasks/Agents/Reviews 视觉基础（需重写数据适配）                                                                                                                                                               |
| 会话 UI                       | `components/native-chat/NativeChatView.tsx`、`NativeChatMessageList.tsx`、`messages/rows/NativeChatMessageRow.tsx`、`composer/NativeChatComposer.tsx`、`composer/editor/NativeChatComposerField.tsx`、`markdown/NativeChatMarkdown.tsx`、`tools/diffs/NativeChatDiffCard.tsx`、`NativeChatDiffView.tsx`、`NativeChatTurnDiffRollup.tsx`、`subagents/NativeChatSubagentSheet.tsx`、`queue/*`、`attachments/*`                                                                                                                                                                                                 | 聊天/工具行/Diff/队列/附件；适配 Zeno store 与 i18n                                                                                                                                                                |
| Workspace UI                  | `components/right-sidebar/file-explorer/panel/FileExplorer.tsx`；`components/editor/EditorPanel.tsx`、`EditorContent.tsx`、`monaco/MonacoEditor.tsx`、`diff/monaco-view/DiffViewer.tsx`；`components/diff-comments/useDiffCommentDecorator.tsx`、`DiffCommentCard.tsx`；`components/terminal-pane/TerminalPane.tsx`；`components/right-sidebar/checks-panel/ChecksPanel.tsx`；`components/right-sidebar/source-control/panel/SourceControl.tsx`                                                                                                                                                              | 文件树/Monaco 编辑器/Diff 审查注释/终端面板/检查面板（测试面板需重写为 Zeno 质量门结果）                                                                                                                           |
| 设置 UI                       | `components/settings/page/settings-page-renderer.tsx`；`section-layout/SettingsGroup.tsx`；`form-controls/SettingsFormControls.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 设置分组与表单样式                                                                                                                                                                                                 |
| 命令面板 / 跳转               | `components/cmd-j/palette-results.ts`；`components/worktree-jump/WorktreeJumpPalette.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 全局跳转                                                                                                                                                                                                           |
| 组件 fixture                  | `src/renderer/src/component-fixtures/component-fixture.ts`；593 个 `*.fixture.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 组件级截图/回归方式                                                                                                                                                                                                |

### 2.2 明确不采用（或仅作思路参考）

- `src/main/native-chat/agent-session-journal/*`：双 SQLite DB + writer worker + reader worker 池 + 大规模迁移/修复，深度绑定 Orca 会话权威模型；Zeno 的会话权威保持 pi JSONL。
- provider-neutral host 全套：`StructuredAgentSessionHost`、acquisition/lease/fence、持久化投递与重放；Zeno 自建更小的 Orchestrator + WorkerManager。
- `src/main/pi/rpc/relay/*`（daemon、reattach、quit-survival）、provider-relay。
- `src/main/runtime/orchestration` 的 federation/crew/dock/remote 部分与 `orchestration.db` 原样实现。
- 远程/WSL/SSH/cloud/mobile/bots/automations/plugins 周边。
- i18next 与 24MB locale JSON、插件语言/主题包 —— 保留 Zeno `zh` 键源 + `t()`。
- Orca 的 managed agent CLI、hook server（OSC 7501）、utility worker host 用于 journal 的部分。
- 一次性搬入 Orca 全套 store slices —— 保持 Zeno zustand `shell-store`，新增按需 slices 与 keyed subscriptions。

---

## 3. 目标架构设计

### 3.1 进程与模块拓扑

```text
Renderer (React)
  pages: Home | Manager | Tasks | Agents | Workspace | Reviews (+ 现有 settings 等)
  store: shell-store + 新增 orchestrator slices（按 ID 订阅）
        │  window.zeno.* (typed preload bridge, sender-verified IPC)
Preload
        │
Electron Main
  ├─ Orchestrator（确定性控制系统，非 LLM）
  │    ├─ TaskStore / repositories（SQLite: node:sqlite + 版本迁移）
  │    ├─ PlanValidator（依赖存在、环检测、冲突、验收标准、可执行性）
  │    ├─ TaskScheduler（DAG ready 选择、全局/项目并发上限、重试、超时、恢复）
  │    ├─ WorkerManager（每个 AgentRun 独立 utilityProcess；映射 runtimeId↔runId；事件落 RunEvent）
  │    ├─ WorkspaceManager（per-task worktree、失败回滚、集成合并、冲突检测、清理）
  │    ├─ QualityGateRunner（test/lint/typecheck/build 命令，结果持久化）
  │    ├─ ApprovalService（plan/merge/push/deploy/risky_tool 审批持久化与强制点）
  │    └─ EventLog（RunEvent 追加、幂等/去重、推送给 renderer）
  ├─ Manager / Planner / Worker / Reviewer：都是 pi AgentSession，跑在各自 utilityProcess host 中
  └─ 保留现有 HostSupervisor / packages / settings / pet / 更新等能力（逐步 refactor 成模块）
        │  HostCommand / HostEvent（协议升级）
utilityProcess Agent Host（每 run 一个）
  └─ packages/agent-runtime createPixRuntime() → pi SDK AgentSessionRuntime
       └─ 角色 prompt、customTools（代理回 main Orchestrator）、审批 gate 扩展
```

### 3.2 数据模型（Phase 3 落 SQLite，`userData/zeno.db`）

- **Project**：`id, path, name, createdAt, updatedAt`
- **TaskPlan**：`id, projectId, goal, status(draft/awaiting_approval/approved/executing/completed/cancelled/superseded), createdAt, approvedAt, approvedBy`
- **Task**：`id, planId, projectId, title, description, acceptanceCriteria[], priority, estimatedComplexity, requiredCapabilities[], suggestedAgentRole, workspaceRequirements, status, dependsOn[], createdAt, updatedAt`
- **Agent**：`id, role(manager/planner/developer/reviewer/tester), name, provider('pi'), model?, systemPrompt?, capabilities[], createdAt`（团队角色定义；Manifest 可配置）
- **AgentSession**：`id, agentId, piSessionFile, cwd, createdAt, lastResumedAt`（只存指针/元数据，不复制 pi 会话内容）
- **AgentRun**：`id, taskId, agentId, sessionId, workspaceId, attempt, dispatchId, status(queued/starting/running/waiting_permission/waiting_input/succeeded/failed/cancelled/timed_out/interrupted), startedAt, endedAt, exitReason, error`
- **Workspace**：`id, projectId, taskId, path, branch, baseCommit, status(creating/ready/failed/cleaning/removed), createdAt, cleanedAt`
- **RunEvent**：`id, runId, taskId, seq, type, payloadJson, ts`（追加；每 run 单调 seq + 唯一约束 `(runId, seq)`）
- **TaskHandoff**：`id, taskId, fromRunId, toRunId, summary, artifactsJson, createdAt`
- **Review**：`id, taskId, runId, reviewerRunId, status(pending/in_review/changes_requested/approved/rejected), summary, commentsJson, createdAt`
- **Approval**：`id, projectId, taskId?, runId?, kind(plan/merge/push/deploy/risky_tool), payloadJson, status(pending/approved/rejected/expired), requestedAt, decidedAt`
- **QualityGateResult**（或并入 RunEvent）：`id, taskId, runId, name, command, exitCode, status, outputExcerpt, durationMs`

核心状态机（纯函数 + DB 事务 CAS）：

- Task：`pending → ready → running → waiting_review → (needs_fix → ready) | waiting_approval → merging → completed`；异常出口 `blocked / failed / cancelled`。依赖失败则后续任务 `blocked`。
- Run：`queued → starting → running → (waiting_permission/waiting_input → running) → succeeded | failed | cancelled | timed_out | interrupted`。
- Plan：`draft → awaiting_approval → approved → executing → completed | cancelled | superseded`。
- Workspace：`creating → ready → cleaning → removed`；`creating → failed`（已创建资源必须回滚）。
- Review：`pending → in_review → changes_requested | approved | rejected`。
- Approval：`pending → approved | rejected | expired`。

约束：同一 Task 同时最多一个活跃 Run；`Task.status` 只经 Orchestrator 事务变更；`dispatchId` 作为完成结算栅栏防重；`RunEvent` 以 `runId+seq` 去重。

### 3.3 Manager 与 Planner（不是 Prompt）

- **Orchestrator 在 main 中确定性执行**：状态、调度、权限、事件、恢复全由它负责；LLM 不能直接改 DB。
- **Manager Agent**：一个带专用 tool 集的 pi session（前台聊天页），通过 host 代理工具与 main Orchestrator 交互：
  - `zeno_plan_propose(goal, tasks, deps, acceptanceCriteria, priority, complexity, capabilities, agentRole, workspaceRequirements)` → `PlanValidator` 校验 → 建 draft plan；重要计划创建 `Approval(kind=plan)` 等待用户确认。
  - `zeno_plan_get` / `zeno_plan_update`（执行前调整，重新校验）/ `zeno_task_status`
  - `zeno_task_retry` / `zeno_task_cancel` / `zeno_task_reassign` / `zeno_task_handoff`
  - `zeno_worker_message`（向运行中 worker steer/followUp）/ `zeno_worker_stop`
  - `zeno_approval_request(kind, payload)` / `zeno_review_request`
  - `zeno_delivery_summary`（聚合结果、diff、review、gate 结果）
  - 所有工具参数在 main 侧二次校验；权限规则在 Orchestrator 执行。
- **Planner**：独立角色 session（只读工具 read/grep/find/ls + 规划专用 `zeno_submit_plan`），输入 goal + 仓库上下文；输出经 `PlanValidator` 校验（依赖存在、DAG 无环、冲突、验收标准非空、可执行任务、可安全并行），失败时带错误反馈给 Planner 重试（有次数上限）；产出 TaskPlan 存 draft，由 Manager 汇总、用户可确认。
- **PlanValidator**（纯函数，`apps/desktop/src/main/orchestrator/plan-validator.ts`）：返回 `{ ok, errors, normalizedPlan }`；测试覆盖环、悬空依赖、空验收标准、重复任务、并行文件冲突提示。

### 3.4 调度与 Worker 生命周期

- `TaskScheduler`：`selectReadyTasks(snapshot, { maxConcurrency, perProjectLimit })` 纯函数 + `Scheduler` 驱动。默认并发 4（可配置，对齐 Orca Coordinator 的 `maxConcurrent`）。事件驱动：plan 批准、run 结算、审批完成、重试/取消、超时定时器、应用启动恢复。
- `WorkerManager`：每个 `AgentRun` 创建独立 utilityProcess host（cwd = 任务 worktree，sessionFile 由 pi SDK 在 pi session 目录创建；不写 pi home 配置）。`runtimeId ↔ runId` 映射；`RuntimeEvent` 全量投影进 `RunEvent` 并推送给 renderer（按 `runId` 路由，不再依赖"前景/后台"区分）。后台 worker 的 `extensionUi.request` 转为 `Approval`（confirm/select）或 `Question` 实体进入 UI 审批队列，不再丢弃。
- 结算检测：pi `agent_settled` + `waitForIdle` 快照；主进程对 worker 30s 心跳/空闲检查；退出分类（`host.spawn失败 / 非零退出 / OOM / 取消` → Run 状态）。
- 失败恢复：
  - 进程异常退出 → Run `failed/interrupted`，可重试：新 Run（attempt+1）复用同一 Task workspace，优先 `sessionFile` 续跑 pi session（有 handoff 摘要上下文）；超过 `maxAttempts` → Task `failed`。
  - 应用重启 → 启动恢复器读取 `running/starting` Run 与 Workspace：杀掉残留 PID（如记录），将 Run 标为 `interrupted`，按策略重新入队；DB 事务保证不会重复结算（dispatchId + 状态 CAS）。
- 取消：`zeno_worker_stop` → host abort（沿用现有 abort 20s 超时 + 强制 kill），等待退出，清理 PTY/进程；Workspace 保留为 `ready` 供查看，Task `cancelled`。
- Handoff：`TaskHandoff` 记录 from/to run 摘要与产物路径；新 run 的 prompt 自动拼入 handoff、review comments、前次 gate 失败输出。

### 3.5 Workspace Manager

- 任务创建 worktree：基于 Zeno 现有逻辑（`Documents/Zeno/worktrees/<repo>` / 自定义根）拆出模块，吸收 Orca 的创建选项、分支名校验、路径 containment、失败清理（`discardPreparedWorktree` 思路：创建/初始化失败 → 删除 worktree + 删除分支 + Workspace `failed`）。
- Workspace 记录与 Task/Run 绑定；base commit 固定；文件变更监控用 git status/diff（轮询或 fs watcher 可选）。
- 集成：任务通过 review + 用户审批后，由 Orchestrator 串行合并任务分支到集成分支（默认合并到项目当前分支或专用 integration 分支，可配置）；合并前校验 worktree 干净、base 未漂移（stale-base 拒绝，参考 Orca `dispatchTaskToWorker` 的 stale base 拒绝）；冲突 → Task `blocked`，记录冲突文件并生成 handoff 供解决 Run。
- 清理：完成后按保留策略（保留最近 N 天/N 个）清理 worktree，默认不自动删除含未合并提交的分支；用户显式删除。
- **Git worktree 不是安全沙箱**：权限与高风险操作仍由 ApprovalService 把关。

### 3.6 Quality Gate 与 Reviewer

- **QualityGateRunner**：在任务 worktree 内执行命令（`execFile` 无 shell；超时/输出截断/后代进程终止，参考 Orca `workspace-hooks/hooks.ts` `runHook`）。命令来源：项目配置（如 `package.json` scripts：`typecheck`/`lint`/`test`/`build` 探测）+ `zeno` 配置；结果写 `QualityGateResult` 并入 RunEvent。每个 gate 有状态 `passed/failed/skipped/error`。
- **Reviewer Agent**：独立 pi session（只读工具 + `zeno_submit_review`），输入：任务描述、验收标准、`git diff`（baseCommit..HEAD + 未提交变更）、gate 结果、关联文件；输出结构化 Review（verdict、summary、comments[file,line,severity,body]）。Reviewer 不做修改。
- 流程：Developer run 结算 → 自动 gates → Reviewer run → `approved` → Task `waiting_approval`（用户审批合并/推送/部署）→ 合并；`changes_requested` → Task `needs_fix` → 新 Developer run（handoff 注入 review comments + gate 输出），循环上限可配置。
- 高风险操作强制点：merge/push/deploy 一律要 `Approval(kind=...)` 且由 main 在执行前检查（不是 UI 层约定）；worker 的 bash/edit/write 可按策略要求用户预览审批（pi extension `tool_call` hook 或运行前后检查）。

### 3.7 UI 结构（保持 Zeno 主题与 i18n）

- Shell：左侧 rail + 导航：Home / Manager / Tasks / Agents / Workspace / Reviews（保留 Settings、Projects 等既有入口）；`shell-store` 扩展 `view` union 与路由（无外部 router 也可，或引入轻量状态路由）；懒加载页面 + `RecoverableRenderErrorBoundary`。
- Home：项目概览、进行中的 plan/任务进度、Agent 运行状态、待审批队列（Approval + Question + Review 待办）、最近活动。
- Manager：Manager 对话（复用 Zeno 现有 chat 栈：timeline/composer/queue/extension UI），侧栏展示当前目标、计划摘要、任务拆分、Agent 分配、待确认决策。
- Tasks：任务列表 + Kanban（按状态）+ DAG 视图（依赖边；可用 SVG/布局算法实现，标记阻塞/并行就绪/运行中/待审批）；详情抽屉显示验收标准、负责人、依赖、run 历史、handoff、gate 结果、diff。
- Agents：角色分组（Manager/Planner/Developer/Reviewer/Tester），每个 Agent 的当前任务、session、workspace、运行状态、最近事件、错误。
- Workspace：文件树（改自 Orca FileExplorer）、Monaco 编辑器（Orca EditorPanel/MonacoEditor 适配）、通用终端（xterm + node-pty，扩展 Zeno 的 pty 层；保留 pi TUI 入口）、Agent Chat（按 run 维度展示）、Git Diff（DiffViewer）、测试/gate 结果面板（改写 Orca ChecksPanel）。
- Reviews：Developer 交付摘要、独立 Reviewer 意见（行级评论卡片，Orca diff-comments 适配）、gate 状态、diff、用户批准/拒绝（merge/push/deploy 按钮受 ApprovalService 约束）。
- i18n：所有新增文案走 Zeno `t()`，`zh`/`en` 锁步；不引入 i18next。Dialog 遵守 `docs/llm-wiki/dialogs.md`。

### 3.8 协议与安全变更

- `IPC_PROTOCOL_VERSION` 升级（1 → 2）并同步 `isHostCommand`/`isHostEvent` 校验器；新增：
  - HostCommand：`orchestrator.toolResult`（代理工具返回）、`worker.configure`（角色/systemPrompt/审批策略/工具白名单）等（具体命名在 Phase 2 契约评审时冻结）。
  - HostEvent：`orchestrator.toolRequest`（requestId、toolName、args）、`worker.heartbeat`（如需）。
- Main 新 IPC 域（全部走统一可信 sender 包装）：`zeno:orchestrator:*`、`zeno:task:*`、`zeno:artifact:*`（diff/files）、`zeno:review:*`、`zeno:approval:*`、`zeno:workspacefs:*`；preload 同步类型 `ZenoDesktopApi`。
- 文件访问 IPC 必须经过 `resolveAuthorizedPath`（realpath + allowed roots + worktree containment）；写文件/删除防 symlink；git 路径校验 `git rev-parse --show-toplevel` 后 containment。
- 审批执行点全部在 main：`ApprovalService.assertApproved(approvalId, payloadHash)`。

---

## 4. 文件级迁移清单

> 复用方式：**直接复用**＝逻辑基本不动（必要时改 import/类型）；**适配**＝保留核心算法/组件，改接 Zeno 类型/store/i18n/IPC；**重写**＝Zeno 自建；**不采用**＝不搬。

### 4.1 Phase 2 基础融合

| #   | Orca 源文件 / 符号                                                                                                                                                                                                                                                                                                                                                                                                                                            | Zeno 目标位置                                                                                                | 复用方式              | 依赖 / 测试                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `src/main/utility-worker-host/utility-worker-host-crash-loop.ts` `UtilityWorkerHostCrashLoop`                                                                                                                                                                                                                                                                                                                                                                 | `apps/desktop/src/main/host/crash-loop.ts`                                                                   | 适配                  | 无外部依赖；测试滑动窗口、latch、retry 清零                                                                                                           |
| 2   | `src/main/utility-worker-host/utility-worker-relay-budget.ts` `UtilityWorkerRelayBudget`                                                                                                                                                                                                                                                                                                                                                                      | `apps/desktop/src/main/host/relay-budget.ts`                                                                 | 适配                  | 测试预算/ack/超时/首条直通                                                                                                                            |
| 3   | `src/main/pi/rpc/rpc-protocol.ts:84` `piRpcSkippedEvent` + `src/main/jsonl-rpc/peer-limits.ts` 阈值思路                                                                                                                                                                                                                                                                                                                                                       | `apps/desktop/src/agent-host/event-limits.ts` + `packages/contracts` `RuntimeEvent` 扩展/截断策略            | 适配                  | 在 host `post()` 前做大小上限与截断；测试超大 tool output                                                                                             |
| 4   | `src/main/ipc/renderer-requests/main-renderer-sender-trust.ts` `isFullTrustRendererSender`                                                                                                                                                                                                                                                                                                                                                                    | `apps/desktop/src/main/ipc/sender-trust.ts`                                                                  | 适配                  | 复用现有 `assertTrustedSender` 注册窗口集合；逐个套用到全部 `ipcMain.handle`                                                                          |
| 5   | `src/main/ipc/lazy-ipc-handle-group.ts` `registerLazyIpcHandleGroup`                                                                                                                                                                                                                                                                                                                                                                                          | `apps/desktop/src/main/ipc/lazy-handle-group.ts`                                                             | 直接复用              | 用于新 IPC 域并按需迁移旧 handler；测试首次 invoke 加载/失败重试                                                                                      |
| 6   | `src/main/ipc/dialogs/single-flight-open-dialog.ts` `showSingleFlightOpenDialog`                                                                                                                                                                                                                                                                                                                                                                              | `apps/desktop/src/main/ipc/single-flight-dialog.ts`                                                          | 适配                  | 替换现有 pick-folder/pick-attachments/pick-import                                                                                                     |
| 7   | `src/main/filesystem/local-file-io/filesystem-path-containment.ts` `isDescendantOrEqual` 等 + `filesystem-auth.ts` `resolveAuthorizedPath` + `ipc/worktrees/paths/worktree-logic.ts` `ensurePathWithinWorkspace`                                                                                                                                                                                                                                              | `apps/desktop/src/main/workspace/path-containment.ts`                                                        | 适配                  | realpath/symlink/前缀绕过测试                                                                                                                         |
| 8   | `src/main/git/worktrees/creation/worktree-add.ts` `addWorktree`、`worktree-operation-options.ts`、`worktree-preparation-discard.ts` `discardPreparedWorktree`、`ipc/worktrees/creation/worktree-branch-name.ts` `computeBranchName`、`worktree-name-sanitization.ts` `sanitizeWorktreeName`、`removal/worktree-removal.ts` `removeWorktree`、`worktree-removal-preflight.ts` `assertWorktreeCleanForRemoval`、`workspaces/removal/worktree-removal-safety.ts` | `apps/desktop/src/main/workspace/worktrees.ts`                                                               | 适配                  | 重构现有 `createGitWorktree`/`removeGitWorktree`；真实 git 临时仓库测试：创建、失败回滚、脏树拒绝、主 worktree 拒绝、危险路径拒绝、嵌套 worktree 拒绝 |
| 9   | `src/main/git/source-control/status/status-read.ts` `getStatus`、`diffs/file-diff.ts` `getDiff`、`mutations/staging.ts` `stageFile`/`resolveConflict`/`bulkStageFiles`、`mutations/commit-changes.ts` `commitChanges`                                                                                                                                                                                                                                         | `apps/desktop/src/main/workspace/git.ts`                                                                     | 适配                  | 合并/替代 `main/git-ops.ts`；真实 git 测试 diff/stage/commit/conflict                                                                                 |
| 10  | `src/main/workspace-hooks/hooks.ts` `runHook`（超时/后代终止/非交互 env）                                                                                                                                                                                                                                                                                                                                                                                     | `apps/desktop/src/main/orchestrator/command-runner.ts`                                                       | 适配                  | 作为质量门与 setup 命令执行器；测试超时、子进程树清理                                                                                                 |
| 11  | `src/main/sqlite/sync-database.ts` `SyncDatabase` + `persistence/profile-state/database/profile-state-database.ts` 版本化 schema 模式                                                                                                                                                                                                                                                                                                                         | `apps/desktop/src/main/orchestrator/db/database.ts` + `migrations.ts`                                        | 适配                  | 先做 Electron 43 `node:sqlite` 可用性 spike（本机 Node 24 已通过）；测试空库初始化、迁移幂等、CAS 事务                                                |
| 12  | `src/renderer/src/components/error-boundaries/RecoverableRenderErrorBoundary.tsx`、`src/renderer/src/app-shell/startup/lazy-with-retry.ts`                                                                                                                                                                                                                                                                                                                    | `apps/desktop/src/renderer/components/RecoverableRenderErrorBoundary.tsx`、`renderer/lib/lazy-with-retry.ts` | 适配                  | 替换 translate/crash report 接 Zeno `t()` 与 `showAppError`；测试 resetKey/lazy 重试                                                                  |
| 13  | `src/renderer/src/store/use-app-store-keys.ts`、`keyed-subscriptions/record-entry-subscriptions.ts`、`shallow.ts`                                                                                                                                                                                                                                                                                                                                             | `apps/desktop/src/renderer/store/keyed.ts`                                                                   | 适配                  | 包装 zustand `useShellStore`；测试按 ID 通知隔离                                                                                                      |
| 14  | `src/renderer/src/assets/main.css` token 组 + `docs/STYLEGUIDE.md` / `docs/styleguide/*.md`                                                                                                                                                                                                                                                                                                                                                                   | `apps/desktop/src/renderer/styles.css` + `docs/llm-wiki/styleguide.md`                                       | 适配                  | token 角色对齐/扩展；不破坏现有主题皮肤                                                                                                               |
| 15  | `src/renderer/src/components/ui/*`（`sonner`、`toast`、`progress`、`sheet`、`context-menu`、`checkbox`、`radio-group`、`card`、`accordion`、`toggle-group`、`slider`、`LoadingSpinner`、`DelayedLoadingStatus`、`ShortcutKeyCombo`、`virtualized-list`、`hover-card`、`button-group`、`security-surface`）                                                                                                                                                    | `apps/desktop/src/renderer/components/ui/`                                                                   | 直接复用（补 NOTICE） | 依赖 `radix-ui`/`sonner`/`cmdk`（核对 Zeno catalog 版本，必要时新增依赖）                                                                             |
| 16  | `src/main/window/security/privileged-window-navigation.ts`                                                                                                                                                                                                                                                                                                                                                                                                    | 并入 `apps/desktop/src/main/index.ts` 窗口安全                                                               | 适配                  | 与现有 `will-navigate`/`setWindowOpenHandler` 合并                                                                                                    |

### 4.2 Phase 3 Manager / 任务系统

| #   | Orca 源文件 / 符号                                                                                                                                                                                                                                                           | Zeno 目标位置                                                                                                                                     | 复用方式                         | 依赖 / 测试                                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 17  | `src/main/runtime/orchestration/db/orchestration-records.ts`（`MESSAGE_TYPES`、`TaskStatus`、`WorkerDispatchRow`、`DispatchContextRow`）                                                                                                                                     | `apps/desktop/src/main/orchestrator/types.ts`                                                                                                     | 参考/重写                        | 按 Zeno 数据模型（§3.2）扩展 Planner/Review/Approval                                                           |
| 18  | `src/main/runtime/orchestration/db/tasks/task-store.ts` `createTask`/`promoteReadyTasks`；`task-status-transition.ts` `updateTaskStatus`                                                                                                                                     | `apps/desktop/src/main/orchestrator/task-store.ts` + `state-machines.ts`                                                                          | 重写（借状态迁移语义）           | SQLite 事务 + CAS；测试非法迁移拒绝、依赖就绪提升、幂等                                                        |
| 19  | `src/main/runtime/orchestration/coordinator/coordinator.ts` `Coordinator`（`maxConcurrent`、`dispatchReadyTasks`、`evaluateDagConvergence`）                                                                                                                                 | `apps/desktop/src/main/orchestrator/scheduler.ts`                                                                                                 | 重写（借并发/就绪/DAG 收敛语义） | 纯函数 `selectReadyTasks` + 事件驱动；测试并发上限、依赖、重试、取消                                           |
| 20  | `src/main/runtime/orchestration/coordinator/dispatch/coordinator-task-dispatch.ts` `dispatchTaskToWorker`（stale-base 拒绝、dispatch fence）                                                                                                                                 | `apps/desktop/src/main/orchestrator/worker-manager.ts`                                                                                            | 适配思路                         | dispatchId 防重结算；测试重复完成事件幂等                                                                      |
| 21  | `src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts` `buildDispatchPreamble`; `workers/lifecycle/lifecycle-reconciliation.ts` `reconcileLifecycleMessage`                                                                                             | `apps/desktop/src/main/orchestrator/prompts.ts` + `settlement.ts`                                                                                 | 适配                             | Worker/Reviewer 角色 prompt 模板；测试结算幂等                                                                 |
| 22  | `src/main/pi/rpc/rpc-turns.ts` `PiRpcTurns`、`prompts/rpc-prompt-delivery.ts` `PiRpcPromptDelivery`、`rpc-idle-check.ts` `PiRpcIdleCheck`、`rpc-exit-classification.ts` `piExitFailure`、`rpc-extension-dialogs.ts` `piRpcDialogPresentation`、`rpc-protocol.ts` `piRpcIdle` | `packages/agent-runtime/src/runtime-events.ts`（投影到 SDK 事件）+ `apps/desktop/src/agent-host/index.ts` + `main/orchestrator/run-settlement.ts` | 适配                             | 为 SDK `AgentSessionEvent` 补 admitted/settled、空闲确认、退出分类；测试                                       |
| 23  | `src/main/native-chat/agent-session-wire/providers/structured-agent-session-adapter.ts` `StructuredAgentSessionAdapter`（仅接口形状）                                                                                                                                        | `packages/agent-runtime/src/provider.ts`（`AgentProvider`/`AgentRuntime`/`AgentSession` 最小接口）                                                | 重写（形状参考）                 | 不引入完整 host/fence 机制；仅 pi 实现                                                                         |
| 24  | `src/main/pi/rpc/prompts/rpc-prompt.ts` 附件/提示校验思路；`packages/agent-runtime/src/index.ts` `createPixRuntime` 现有实现                                                                                                                                                 | `packages/agent-runtime/src/index.ts` 扩展 `customTools`/`inline extension` 注入与角色配置                                                        | 适配                             | 代理工具通过 `orchestrator.toolRequest/toolResult` 往返 main；测试零写入 pi home（延续 `zero-injection` 测试） |
| 25  | `src/shared/orchestration/approvals/worker-approval-payload.ts` `WorkerApprovalPayloadSchema` / `worker-approval-record.ts`                                                                                                                                                  | `packages/contracts/src/approvals.ts`                                                                                                             | 适配                             | Approval 载荷/结果校验                                                                                         |

### 4.3 Phase 4 多 Agent 协作

| #   | Orca 源文件 / 符号                                                                               | Zeno 目标位置                                    | 复用方式       | 依赖 / 测试                                                             |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------ | -------------- | ----------------------------------------------------------------------- |
| 26  | `src/main/utility-worker-host/utility-worker-host.ts` 的 retry/backoff 与健康检查思路            | `apps/desktop/src/main/host/worker-pool.ts`      | 重写（借模式） | 每 run 独立 utilityProcess；测试并发上限、崩溃检测、取消清理            |
| 27  | `src/main/pi/rpc/relay/`（仅参考 keep/reattach 思路，不移植 daemon）                             | `apps/desktop/src/main/orchestrator/recovery.ts` | 重写           | 启动恢复：interrupted run 重排、pi session 续跑、PID 清理；测试重启恢复 |
| 28  | `src/main/runtime/orchestration/messaging/send-methods.ts`、`mailbox/runtime-message-waiters.ts` | `apps/desktop/src/main/orchestrator/messages.ts` | 适配           | Worker→Manager 汇报/提问/升级；测试送达与去重                           |

### 4.4 Phase 5 质量门 / 审核 / 审批 / 集成

| #   | Orca 源文件 / 符号                                                                                                                                                                  | Zeno 目标位置                                                                    | 复用方式                    | 依赖 / 测试                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------- |
| 29  | `src/main/workspace-hooks/hooks.ts`（已列 #10）                                                                                                                                     | `apps/desktop/src/main/orchestrator/quality-gate.ts`                             | 重写（复用 command-runner） | 探测并执行 test/lint/typecheck/build；结果持久化；测试            |
| 30  | `src/renderer/src/components/native-chat/prompts/NativeChatApprovalCard.tsx`、`NativeChatQuestionCard.tsx`、`components/native-chat/worker-approvals/NativeChatWorkerApprovals.tsx` | `apps/desktop/src/renderer/components/approvals/*`                               | 适配                        | 依赖 Zeno `t()`、`ConfirmDialog` 规则、审批 store slice           |
| 31  | `src/renderer/src/components/editor/diff/monaco-view/DiffViewer.tsx`、`components/diff-comments/useDiffCommentDecorator.tsx`、`DiffCommentCard.tsx`                                 | `apps/desktop/src/renderer/components/review/*`                                  | 适配                        | 依赖 `monaco-editor`（新增依赖）与 review slice                   |
| 32  | Reviewer 角色（无 Orca 对应，重写）                                                                                                                                                 | `apps/desktop/src/main/orchestrator/reviewer.ts` + `packages/agent-runtime` 角色 | 重写                        | 独立 session、只读工具、结构化 `submit_review`；测试 verdict 流程 |
| 33  | 集成/合并/冲突（Orca `diffs`/`staging`/`resolveConflict` #9 复用）                                                                                                                  | `apps/desktop/src/main/orchestrator/integration.ts`                              | 重写                        | 串行合并、base 漂移拒绝、冲突 → blocked；测试真实 git 仓库        |

### 4.5 Phase 6 UI 与产品化

| #   | Orca 源文件 / 符号                                                                                                                                                                                                                                                                                                                                                                                           | Zeno 目标位置                                                                   | 复用方式       | 依赖 / 测试                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------- |
| 34  | `src/renderer/src/app-shell/AppWorkspaceShell.tsx`、`components/app-rail/AppRail.tsx`                                                                                                                                                                                                                                                                                                                        | `apps/desktop/src/renderer/components/shell/*`                                  | 适配           | 扩展 `ShellView`、rail 导航、pending approval 角标；e2e                                                 |
| 35  | `components/tab-group/TabGroupSplitLayout.tsx`、`TabGroupSplitNodeTree.tsx`、`TabGroupPanel.tsx`、`components/tab-bar/TabBar.tsx`、`TabGroup/retained-pane/RetainedPaneHost.tsx`                                                                                                                                                                                                                             | `apps/desktop/src/renderer/components/tabs/*`                                   | 适配           | 标签/分屏/保留挂载；依赖 tab slice                                                                      |
| 36  | `components/dashboard/board/AgentKanbanBoard.tsx`、`AgentKanbanCard.tsx`、`components/sidebar/workspace-board/surface/WorkspaceKanbanDrawer.tsx`、`components/activity/inbox/ActivityInbox.tsx`、`components/activity/sidebar/SidebarAgentsList.tsx`                                                                                                                                                         | `apps/desktop/src/renderer/components/{home,tasks,agents}/*`                    | 适配           | Home/Tasks/Agents 数据适配到 Zeno orchestrator store                                                    |
| 37  | `components/native-chat/NativeChatView.tsx`、`NativeChatMessageList.tsx`、`messages/rows/NativeChatMessageRow.tsx`、`composer/NativeChatComposer.tsx`、`composer/editor/NativeChatComposerField.tsx`、`markdown/NativeChatMarkdown.tsx`、`tools/diffs/NativeChatDiffCard.tsx`、`NativeChatDiffView.tsx`、`NativeChatTurnDiffRollup.tsx`、`subagents/NativeChatSubagentSheet.tsx`、`queue/*`、`attachments/*` | `apps/desktop/src/renderer/components/chat/*`（或逐步替换 Zeno 现有 chat 组件） | 适配/部分重写  | Zeno 已有 timeline/composer 栈可保留；按 run 维度多会话展示需扩 store；diff 卡可先接 `ContentCodeBlock` |
| 38  | `components/right-sidebar/file-explorer/panel/FileExplorer.tsx`                                                                                                                                                                                                                                                                                                                                              | `apps/desktop/src/renderer/components/workspace/FileExplorer.tsx`               | 适配           | 需要 main 文件树 IPC + `path-containment`                                                               |
| 39  | `components/editor/EditorPanel.tsx`、`EditorContent.tsx`、`monaco/MonacoEditor.tsx`                                                                                                                                                                                                                                                                                                                          | `apps/desktop/src/renderer/components/workspace/editor/*`                       | 适配           | 新增 `monaco-editor` 依赖；file read/write IPC                                                          |
| 40  | `components/terminal-pane/TerminalPane.tsx`、`TerminalWorkbenchContainer.tsx`                                                                                                                                                                                                                                                                                                                                | `apps/desktop/src/renderer/components/workspace/terminal/*`                     | 适配           | 通用 PTY IPC（node-pty 已在 Zeno catalog）；xterm 依赖核对                                              |
| 41  | `components/right-sidebar/checks-panel/ChecksPanel.tsx`                                                                                                                                                                                                                                                                                                                                                      | `apps/desktop/src/renderer/components/workspace/QualityGatePanel.tsx`           | 重写（借布局） | 展示 Zeno `QualityGateResult`，非 CI/PR checks                                                          |
| 42  | `components/settings/page/settings-page-renderer.tsx`、`section-layout/SettingsGroup.tsx`、`form-controls/SettingsFormControls.tsx`                                                                                                                                                                                                                                                                          | `apps/desktop/src/renderer/components/settings/*`                               | 适配           | 新设置项：并发上限、质量门命令、集成分支、审批策略                                                      |
| 43  | `components/cmd-j/palette-results.ts`、`components/worktree-jump/WorktreeJumpPalette.tsx`                                                                                                                                                                                                                                                                                                                    | `apps/desktop/src/renderer/components/CommandPalette.tsx`                       | 适配           | 跳转任务/Agent/workspace                                                                                |
| 44  | `src/renderer/src/component-fixtures/component-fixture.ts` + `*.fixture.tsx` 模式                                                                                                                                                                                                                                                                                                                            | `apps/desktop/src/renderer/component-fixtures/*`                                | 适配           | 复用 Zeno 的 `session-content-demo` 思路，逐页 fixtures                                                 |

---

## 5. 依赖关系图

```text
                    packages/contracts
        (HostCommand/HostEvent v2, Orchestrator domain types, ZenoDesktopApi)
            │                    │                       │
            ▼                    ▼                       ▼
   packages/agent-runtime   apps/desktop/src/main   apps/desktop/src/preload
   (createPixRuntime,        │  Orchestrator        │  (typed bridge, 仅 invoke/on)
    roles, tools proxy,      ├─ db (node:sqlite)    │
    event projection)        ├─ plan-validator      ▼
            │                ├─ scheduler      apps/desktop/src/renderer
            ▼                ├─ worker-manager  ├─ shell/store (zustand + keyed)
      agent-host (utility    ├─ workspace       ├─ pages: home/manager/tasks/
      process per run)       │   ├─ worktrees   │   agents/workspace/reviews
            │                │   ├─ git         └─ ui primitives/design tokens
            └─ pi SDK        │   └─ containment
                             ├─ quality-gate ──► command-runner
                             ├─ approvals
                             └─ recovery
                                    │
              apps/desktop/src/main/workspace/{worktrees,git,path-containment}
              apps/desktop/src/main/host/{crash-loop,relay-budget,worker-pool}
              apps/desktop/src/main/ipc/{sender-trust,lazy-handle-group,single-flight-dialog}
```

数据流（一次任务）：

```text
User goal → Manager(chat) → zeno_plan_propose → PlanValidator → TaskPlan(draft)
  → [Approval(plan)] → approved → Scheduler.selectReadyTasks
  → WorkspaceManager.createWorktree(task) → WorkerManager.spawn(run, cwd=worktree)
  → pi SDK run → RuntimeEvents → RunEvent log → agent_settled → Run.succeeded
  → QualityGateRunner(task workspace) → Reviewer run(read-only diff+criteria)
  → Review.approved → [Approval(merge)] → Integration.merge → Task.completed
```

---

## 6. 风险清单

| #   | 风险                                                                                              | 影响                 | 缓解措施                                                                                                                                   | 阶段       |
| --- | ------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| R1  | `main/index.ts` 5753 行 / 164 IPC 通道，直接大改易回归                                            | 现有功能损坏         | 先抽模块与统一 sender 包装，行为不变 + e2e 回归；新功能只进新模块/新 channel                                                               | Phase 2 起 |
| R2  | `IPC_PROTOCOL_VERSION = 1` 严格相等、校验器穷举                                                   | 协议改动两端不同步   | 同步更新 contracts 类型 + `isHostCommand`/`isHostEvent` + host/main，版本号升 2；集成测试                                                  | Phase 2    |
| R3  | Electron 43 的 `node:sqlite` 可用性未在 Electron 运行时内验证（本机 Node 24.18 已验证）           | 持久化方案受阻       | Phase 2 第一天在 Electron main 做 spike；不可用则改 `better-sqlite3`（需 electron-rebuild）或原子 JSON store                               | Phase 2    |
| R4  | 每个 worker 一个 utilityProcess，并发内存开销                                                     | 内存压力             | 默认并发 4 可配置；空闲 worker park/TTL 回收；监控 heap                                                                                    | Phase 4    |
| R5  | `HostSupervisor` 前景/parked 假设（后台丢弃 extensionUi、部分事件不转发）                         | worker 审批/事件缺失 | WorkerManager 独立于前景概念：按 runtimeId↔runId 路由，后台 extensionUi 入审批队列；保留现有前台 UI 行为                                   | Phase 4    |
| R6  | Pi session 文件并发生成/续跑与 `~/.pi/agent` 共享                                                 | 配置污染/锁冲突      | 每个 run 独立 cwd/worktree；继续只读 pi home，不写入 Zeno 配置；工具用内存注入（`customTools`/inline extension）；沿用 zero-injection 测试 | Phase 2-4  |
| R7  | Git worktree 创建/删除是破坏性操作（脏树、symlink、主 worktree）                                  | 数据丢失             | 采纳 Orca preflight/safety/containment；失败回滚；测试真实 git；合并/push 需审批                                                           | Phase 2/5  |
| R8  | 多任务并行修改冲突 / base 漂移                                                                    | 合并失败或覆盖       | 计划级文件范围冲突提示 + worktree 隔离 + 合并前 base 校验 + 冲突转 blocked + handoff 修复                                                  | Phase 3/5  |
| R9  | 重复/乱序事件导致重复完成或状态回退                                                               | 调度错误             | `(runId,seq)` 唯一、`dispatchId` 结算栅栏、状态机 CAS 事务、幂等 key                                                                       | Phase 3    |
| R10 | 高风险工具执行（bash/write/edit、push、merge、deploy）                                            | 破坏用户代码/环境    | ApprovalService 强制点 + worker 工具审批策略（pi 扩展 hook）+ 路径 containment；不把 worktree 当沙箱                                       | Phase 4/5  |
| R11 | Orca 组件强耦合 Orca store/i18n/IPC                                                               | 复用返工             | 只直接复用展示型/纯逻辑组件；数据组件用 props/adapter 包装；保持 Zeno `t()` 与 zh/en 锁步                                                  | Phase 6    |
| R12 | 新增依赖（monaco-editor、xterm、sonner、dnd-kit 等）与 Zeno vite-plus/Electron 43/React 19 不兼容 | 构建失败             | 先核对 Zeno catalog 与 lockfile；逐个引入并跑 `pnpm build`；Monaco worker 配置在 electron-vite/vite-plus 中验证                            | Phase 6    |
| R13 | 许可证合规（复制 Orca 代码）                                                                      | 法务风险             | 保留 Orca MIT LICENSE 文本；新增 `NOTICE` 标注来源与修改；复制文件保留版权声明；分发时包含 notice                                          | Phase 2 前 |
| R14 | 测试过度依赖真实 LLM                                                                              | 慢/不稳定/不可复现   | 使用现有 `FakeOpenAiServer` 与 scripted runtime fixtures；e2e 用隔离 HOME/PI_CODING_AGENT_DIR                                              | 全程       |
| R15 | 重启恢复不完整（孤儿进程/worktree/一半的 run）                                                    | 资源泄漏/重复执行    | 启动恢复器：进程 PID 记录 + kill、interrupted 重排、worktree 对账、dispatchId 幂等                                                         | Phase 4/6  |
| R16 | Orca Coordinator 是轮询且不含 Planner/Reviewer，直接搬会留下"伪 Manager"                          | 不符合产品定位       | Orchestrator 为确定性系统，Manager/Planner/Reviewer 均为显式 pi session + 校验工具，状态持久化                                             | Phase 3-5  |

---

## 7. 分阶段实施顺序

### Phase 2（下一步）：基础架构融合

1. 合规：根目录加 `NOTICE`（引用 Orca MIT 版权与来源），保留现有 `LICENSE`。
2. 契约：`packages/contracts` 新增 orchestrator 领域类型骨架 + Host 协议 v2（`orchestrator.toolRequest/toolResult`、worker 配置）；更新校验器与测试。
3. 主进程模块化：抽出 `ipc/sender-trust.ts`（统一包装全部 164 个 handler）、`ipc/lazy-handle-group.ts`、`ipc/single-flight-dialog.ts`；把 worktree/git functions 从 `main/index.ts` 抽到 `workspace/worktrees.ts`、`workspace/git.ts`（保留原 IPC 通道行为）。
4. 宿主加固：crash-loop、relay-budget、超大事件截断、host 生命周期单测与 e2e 回归。
5. 持久化 spike：Electron 43 `node:sqlite` 验证 → `main/orchestrator/db`（Database / migrations）。
6. 渲染层基础：`RecoverableRenderErrorBoundary`、`lazy-with-retry`、keyed subscriptions、从 Orca 移植 UI 基础组件与 token；保持现有页面可用。
7. 验收：`pnpm check`、`pnpm test`、`pnpm build` 及现有 e2e 全绿；Phase 2 报告。

### Phase 3：Manager 与任务系统

- Orchestrator 核心：repositories、state machines、plan-validator、scheduler、task store；Manager/Planner 角色与工具代理协议；Plan approval；IPC + preload + 最小 Manager/Tasks UI；单测覆盖状态机/验证器/调度/幂等/恢复。

### Phase 4：多 Agent 协作

- WorkerManager（per-run utilityProcess）、多 worker 并行、per-task worktree 绑定、事件全量路由、后台审批入队、handoff、失败重试/超时/取消/重启恢复；并发与资源释放测试。

### Phase 5：自动质量验证

- QualityGateRunner、Reviewer session、Review 持久化、diff IPC、Approvals 强制点、merge 集成与冲突处理、Reviews UI（Diff + 评论 + 批准）、端到端假模型测试。

### Phase 6：产品化与稳定性

- Home / Manager / Tasks DAG / Agents / Workspace（文件树、Monaco、终端、Diff、测试结果）/ Reviews 完整 UI；Orca shell/tab/分屏适配；崩溃恢复 UI、DB 迁移演练、长时/并发/资源测试、打包发布验证。

---

## 8. 测试策略

- 纯函数优先：state machines、plan-validator、selectReadyTasks、path containment、worktree 命名/参数构造、事件投影 → 单测（硬编码期望）。
- 真实 git 临时仓库测试：worktree 创建/回滚/移除安全、diff/stage/commit/conflict、集成合并。
- 数据库测试：迁移幂等、CAS 并发、唯一约束/去重。
- IPC/协议：`isHostCommand`/`isHostEvent` 往返校验、sender 信任、超大事件。
- e2e 扩展：`apps/desktop/e2e/fixtures.ts` + `FakeOpenAiServer` 驱动 Manager→Plan→Worker→Review→Approval→Merge 全链路（scripted model responses / fake tools）；隔离 HOME/PI_CODING_AGENT_DIR。

---

## 9. 许可与合规

- Orca：MIT License，Copyright (c) 2026 Lovecast Inc.（`references/orca-main/LICENSE`）。
- 任何复制的 Orca 源文件/大段代码需保留版权与许可声明；根目录新增 `NOTICE`，并在 `docs/llm-wiki/` 记录来源文件清单。Zeno 现有 `LICENSE`（MIT, Copyright (c) 2026 aletheics）保持。
