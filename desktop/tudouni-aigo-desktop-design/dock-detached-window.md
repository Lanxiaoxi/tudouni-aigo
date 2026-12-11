# 外侧栏独立窗口（Workspace Dock：贴靠 / 独立两种模式）

状态：已实现（桌面端 8.17.0）。与方案的出入见文末「实现备注」。
范围：只动 `desktop/tudouni-aigo-desktop/`，不改 Go 代码，因此不升仓库根 `VERSION`，只升桌面端版本。

## 1. 目标与已确认的决策

外侧栏（文件 / Git / 终端）支持两种显示模式，用户随时切换：

- **贴靠**：现在的样子，作为主窗口右侧的一列（向外加宽窗口，放不下时向内挤压或浮层）。
- **独立**：一个单独的系统窗口，内容和贴靠时完全相同。

已确认的决策：

| # | 决策 |
| --- | --- |
| D1 | 整个外侧栏一起弹出（文件 + Git + 终端） |
| D2 | 独立窗口跟着主窗口切到同一个工作区 |
| D3 | 最多一个独立窗口 |
| D4 | 「+ 附加文件」：焦点切到独立窗口，在那里选，选完回传主窗口 |
| D5 | 主窗口关闭到托盘或最小化时，独立窗口不受影响，应用真正退出时才关 |
| D6 | 无边框 + 自绘标题栏，与主窗口一致 |
| D7 | 记住模式和独立窗口的位置、大小，下次启动恢复 |
| D8 | 两种模式并存：贴靠头部有「在独立窗口中打开」，独立窗口标题栏有「停靠回主窗口」 |
| D9 | 点独立窗口的 X：关闭窗口并收起外侧栏（`dockOpen=false`），模式偏好仍是「独立」，下次打开仍弹出独立窗口 |

## 2. 现状中与方案相关的事实（已核对代码）

1. **单窗口是现行规格**：`tudouni-aigo/docs/tauri-native-spec.md` 第 112 行「不注册第二个 webview 窗口」。`tauri.conf.json` 里只有 `main` 和 `splash` 两个窗口，`capabilities/default.json` 只授权给 `"windows": ["main"]`。
2. **host 事件是广播**：`src-tauri/src/workspace_host.rs` 用 `app.emit` 发 `workspace-host://line|exit|stderr`。前端 `workspaceHost/tauri.ts` 全局监听，再按 `workspace_id` 分发。两个窗口都会收到同一份输出。
3. **请求编号会撞**：`workspaceHost/client.ts` 第 729–730 行，编号是 `r${counter}`，每个窗口都从 `r1` 数起。回包按编号认领（`onResult`），不是自己发的就丢弃。两个窗口同时连着同一个工作区时，A 的回包会被 B 里同号的请求错收。
4. **第二个窗口连 host 已经支持**：`host_attach` 遇到 host 已在运行时返回 `already_running` 并重放 `init_line`（`workspace_host.rs` 第 198–214 行的注释明确写了「a second client」）。
5. **终端在 host 侧只有一份连接状态**：`internal/workspace/host/terminals.go` 里每个终端只有 `attached` / `live` / `sent` 一组字段。**后 attach 的覆盖前一个，任何一边 detach 都会让两边都停止接收输出**，PTY 尺寸也只有一个。
6. **主窗口的终端卸载时不会断开**：`TerminalDock` 卸载只调 `view.unmount()`，attach 留在 `terminalHosts` 里。客户端有 `termDetach`，但 `TerminalHostManager` 从没调用过。
7. **外侧栏靠会话状态决定工作区**：`selectActiveWorkspaceKey`（`state/workspaceDock/selectors.ts`）和 `activeHostTarget`（`workspaceHost/target.ts`）都从 `activeKey` + `sessions` + `remoteWorkspaces` + `sshHosts` 推导。远程工作区的 target 里可能带 SSH 密码。
8. **跨区操作直接改主窗口 store**：
   - 外侧栏 → 输入框：`dockActions.ts` 的 `insertPathIntoComposer`、`attachWorkspaceFile`；`ExplorerNavigator` 选文件时的 `finishDockPick`；`dragFile.ts` 拖到输入框。
   - 主窗口 → 外侧栏：`PlusMenu` 的 `startDockPick`、`DeliverableCards` 的 `revealWorkspaceFile`、`commands.ts`（`files` / `terminal`）、`workbenchNav.tsx`、`StatusBar`（`runDockShortcut('terminal')` 与终端计数）、`useGlobalKeys`（`runDockShortcut`）、`DockToggle`。
   - 关闭工作区：`WorkspaceSidebar` → `closeWorkspaceResources`（释放终端并结束 host）。
9. **持久化是整份覆盖**：`persistPrefs` 把整个 `aigo.prefs` 写回 localStorage，`saveWorkspaceUi` 把整张 `aigo.workspaceDock.ui` 写回，`syncFromStore` 写 `desktop.json`（只在 hydrate 之后）。两个窗口同源，共享同一个 localStorage。
10. **隐藏的窗口不跑 React effect**：`splash.ts` 的注释记录过实测（effect 延迟到 32.7 s）。主窗口进托盘后仍需响应独立窗口，所以桥接逻辑必须写在 store 订阅和事件监听里，不能放在 `useEffect`。
11. **系统文件拖放只在主窗口监听**：`hooks/useFileDrop.ts` 用 `getCurrentWebview().onDragDropEvent`，按坐标判断落在文件树还是输入框。
12. **向外加宽**：`useDockWindowGrowth(open, width)` 在打开时加宽主窗口，关闭时缩回。

## 3. 总体设计

### 3.1 状态模型

新增两个窗口级偏好（进 `aigo.prefs`，由 `loadPrefs` / `persistPrefs` 校验与写回）：

```ts
dockDetached: boolean;          // 模式偏好：false = 贴靠，true = 独立
dockWindowRect: { x: number; y: number; width: number; height: number } | null; // 物理像素
```

`dockOpen` 的含义扩成「外侧栏可见」，与模式无关：

| dockOpen | dockDetached | 表现 |
| --- | --- | --- |
| false | 任意 | 外侧栏收起；下次打开按 `dockDetached` |
| true | false | 主窗口右侧贴靠（现状） |
| true | true | 独立窗口存在；主窗口不画外侧栏、不向外加宽 |

### 3.2 谁拥有什么（单写者原则）

| 资源 | 贴靠时 | 独立时 |
| --- | --- | --- |
| 会话、输入框、`desktop.json`、`aigo.prefs` | 主窗口 | **仍是主窗口**（唯一写者） |
| 外侧栏窗口级状态（mode、pane、navWidth、termHeight、termVisible、termMaximized）与 `workspaceUi` | 主窗口 | 独立窗口为**编辑者**，改动以补丁形式发给主窗口，由主窗口落盘 |
| 终端的 attach / input / resize | 主窗口 `terminalHosts` | 独立窗口的 `terminalHosts`；主窗口进入**挂起**状态 |
| host 进程生命周期（启动以外的结束） | 主窗口 | 主窗口（独立窗口永不 `close` host，只 `release` 自己的 client） |

独立窗口**不调用** `persistPrefs`、`saveWorkspaceUi`、`syncFromStore`，也不 hydrate `desktop.json`。用模块级的 `isDockWindow()` 判断（由入口设置）：在独立窗口里，`persistPrefs` 和 `saveWorkspaceUi` 改为「把补丁转发给主窗口」。这样 localStorage 始终只有一个写者，不会互相覆盖。

### 3.3 独立窗口的工作区来源

给 store 加一个只在独立窗口里有值的字段：

```ts
dockContext: {
  key: ActiveWorkspaceKey;        // workspaceId / root / remoteWorkspaceId
  target: WorkspaceTarget;        // 含远程连接参数（可能有密码）
} | null;
```

- `selectActiveWorkspaceKey`：`dockContext` 非空时直接返回 `dockContext.key`，否则走原来的推导。
- `activeHostTarget`：`dockContext` 非空时返回 `dockContext.target`。
- `activeWorkspaceIdOf` 同理。

外侧栏各模块已经统一通过这三个函数取工作区，所以组件本身基本不用改。

**上下文不经过 URL**（远程 target 可能带密码）。主窗口把上下文交给 Rust 暂存，独立窗口启动时主动拉取，之后 Rust 每次更新时再 `emit_to("dock")` 推送一次。和 splash 的教训一致：事件没有队列，窗口还没开始监听时发出的事件会丢失，所以首次必须靠拉取。

上下文载荷：

```ts
interface DockContextPayload {
  epoch: number;                         // 主窗口单调递增，独立窗口只接受更大的
  workspace: { key: ActiveWorkspaceKey; target: WorkspaceTarget } | null;
  uiLang: Lang;
  textSize: TextSize;
  dock: { mode; termVisible; termMaximized; navWidth; termHeight }; // 窗口级外侧栏状态
  workspaceUi: Record<string, WorkspaceUiState>;
  pick: DockPick;                        // D4 的待选状态
}
```

### 3.4 窗口间通道

| 方向 | 机制 | 用途 |
| --- | --- | --- |
| 主 → 独立 | `invoke('dock_context_set', payload)`：Rust 存下，再 `emit_to("dock", "dock://context")` | 工作区切换、语言、字号、pick 开始或取消、reveal 文件、执行快捷键 |
| 独立 → 主（启动） | `invoke('dock_context_get')` | 首次拉取，避免丢事件 |
| 独立 → 主 | `emitTo('main', 'dock://to-main', msg)`（`core:event:default` 已含 `allow-emit-to`） | 补丁与动作，见下表 |
| Rust → 主 | `emit_to("main", "dock://window-gone")` | 独立窗口被销毁（兜底，含崩溃） |

主窗口对这些事件的监听全部写在 `main.tsx` 里、React 之外（见事实 10）。

`dock://to-main` 消息：

```ts
type DockToMain =
  | { t: 'prefs'; patch: Partial<DockWindowPrefs> }                    // mode、宽高、折叠等
  | { t: 'workspace_ui'; workspaceId: string; ui: WorkspaceUiState | null }
  | { t: 'insert_path'; path: string }                                 // 右键「插入路径」
  | { t: 'attach_file'; path: string }                                 // 右键「附加」或 pick 完成
  | { t: 'pick_cancel' }
  | { t: 'terminals_changed'; workspaceId: string }                    // 让主窗口刷新终端计数
  | { t: 'rect'; rect: Rect }                                          // 位置或大小变化（防抖 300ms）
  | { t: 'returning' }                                                 // 停靠回主窗口，终端已 detach
  | { t: 'closed' };                                                   // X 关闭，终端已 detach
```

## 4. 关键流程

### 4.1 弹出（贴靠 → 独立）

1. 用户点外侧栏头部的「在独立窗口中打开」。
2. 主窗口执行 `popOutDock()`：
   1. `dockDetached = true`，`dockOpen = true`，落盘。
   2. `DockColumn` 不再渲染：`useDockWindowGrowth(dockOpen && !dockDetached, …)` 让主窗口缩回原宽。
   3. `await terminalHosts.suspend()`：对每个已 attach 的终端 `await termDetach(id)`，然后进入挂起状态（见 §5）。
   4. `await invoke('dock_context_set', 当前上下文)`。
   5. `await invoke('dock_window_open', { rect: dockWindowRect })`。
3. 独立窗口启动（`dock.html` → `src/dock/main.tsx`）：`dock_context_get` → 写入自己的 store → `useDockCapabilities` 连接 host（`already_running` + 重放 init）→ `TerminalDock` 打开 → `term_list` + `term_attach(from_seq = 0)`，从 ring buffer 回放现有输出。

**顺序是硬约束**：主窗口的 detach 必须在独立窗口第一次 attach 之前完成（事实 5：迟到的 detach 会掐断新主人的输出）。步骤 2.3 先 `await`，再做 2.5，这个顺序就有保证。

### 4.2 停靠回主窗口（独立 → 贴靠）

1. 用户点独立窗口标题栏的「停靠回主窗口」。
2. 独立窗口：`await terminalHosts.detachAll()`，然后发 `{ t: 'prefs', …最新状态 }`，再发 `{ t: 'returning' }`。
3. 主窗口收到 `returning`：`dockDetached = false`，`dockOpen = true`，落盘 → `terminalHosts.resume()`（对当前工作区 `sync()`，按每个终端的 `lastSeq` 重新 attach，期间漏掉的输出由 ring 回放）→ `invoke('dock_window_close')`（销毁独立窗口）→ 贴靠列按原逻辑向外加宽并滑入。

### 4.3 关闭独立窗口（D9）

- 标题栏 X：流程同 4.2，最后发 `{ t: 'closed' }`。主窗口处理：`dockOpen = false`，`dockDetached` 保持 `true` → `resume()` → 销毁窗口。
- 系统关闭（Alt+F4、任务栏右键关闭）：`window_close::on_close_requested` 对 `dock` 标签执行 `prevent_close` 并 `emit_to("dock", "window://close-requested")`，由前端走同一套 X 流程。3 秒内没有完成就直接 `destroy`，避免窗口关不掉。
- 兜底：Rust 在 `dock` 的 `WindowEvent::Destroyed` 时 `emit_to("main", "dock://window-gone")`。主窗口如果没先收到 `returning` / `closed`（比如独立窗口崩溃），就按 `closed` 处理并 `resume()`。主窗口的 attach 会覆盖 host 上的旧状态，不需要对方配合。

### 4.4 工作区跟随（D2）

主窗口在 `main.tsx` 里订阅 store（不用 effect）。`dockDetached && dockOpen` 期间，`selectActiveWorkspaceKey` 的 `workspaceId` 一变，或者 `uiLang` / `textSize` 一变，就 `epoch + 1` 并调 `dock_context_set`。

独立窗口收到新上下文后替换 `dockContext`。外侧栏各模块已经按 `workspaceId` 组织，会自然切换。旧工作区的终端在独立窗口的 `terminalHosts` 里保持 attach（独立期间终端的主人是独立窗口，不涉及 host 状态冲突）。

主窗口切到「没有会话」时，`workspace: null`，独立窗口显示现有的「未连接」空状态。

### 4.5 主窗口发起的外侧栏操作（独立模式下改为转发）

在 `workspaceDock` slice 里统一分流，调用方不用改：

| 动作 | 贴靠 | 独立 |
| --- | --- | --- |
| `setDockOpen(true)` / `toggleDock` 打开 | 现状 | `dock_window_open`（已存在就 `dock_window_focus`） |
| `setDockOpen(false)` / `toggleDock` 关闭 | 现状 | 通知独立窗口走 X 流程（4.3） |
| `setDockMode` / `runDockShortcut` / `setDockTermVisible` | 现状 | 先改本地状态，再随上下文推送，然后聚焦独立窗口 |
| `startDockPick('attach')`（D4） | 现状 | 设 `pick`，推送上下文，聚焦独立窗口 |
| `revealWorkspaceFile` | 现状 | 推送 `{ reveal: path }`（上下文里的一次性字段），聚焦独立窗口 |
| `closeWorkspaceResources` | 现状 | 主窗口照旧结束 host，再推送一次上下文，让独立窗口 `disposeWorkspace` |

### 4.6 独立窗口发起的跨窗口操作

`dockActions.ts` 的 `insertPathIntoComposer` 和 `attachWorkspaceFile` 在独立窗口里改为发 `insert_path` / `attach_file`，主窗口收到后调用原函数。

pick 完成：`ExplorerNavigator.selectFile` 在独立窗口里看本地 `dockPick === 'attach'`，是的话就清本地状态并发 `attach_file`。主窗口清自己的 `dockPick`、插入附件，然后 `dock_window_focus_main` 把焦点切回主窗口。Esc 或横幅上的「取消」发 `pick_cancel`。

### 4.7 启动恢复（D7）

主窗口在 splash 交接完成后（`isBootSettled()` 为真、首屏已画），如果 `dockOpen && dockDetached`，就执行 4.1 的 2.4–2.5（启动时终端还没 attach，不需要 suspend，但要把 `terminalHosts` 直接置为挂起）。

`dock_window_open` 在 Rust 侧校验 `rect`：用 `available_monitors()` 判断窗口与某个屏幕的工作区至少有 120×80 的交集，否则丢弃 rect，放到主窗口右侧（放不下就居中）。宽高夹在最小尺寸之上。

## 5. 终端交接：`TerminalHostManager` 的改动

在 `workspaceHost/terminalHostManager.ts` 增加窗口级的挂起状态：

```ts
/** 交出终端：每个已 attach 的终端 detach，之后不再 attach、不再发 resize。 */
async suspend(): Promise<void>;
/** 收回终端：对已绑定的工作区重新 sync，从各自的 lastSeq attach。 */
resume(): void;
/** 独立窗口退出前：detach 所有已 attach 的终端（不 dispose host）。 */
async detachAll(): Promise<void>;
get suspended(): boolean;
```

挂起期间的规则：

- `onTermOutput` / `onTermGap`：忽略（广播仍会到达主窗口的 client）。不写入 `TermStream`，`lastSeq` 保持在 detach 那一刻，`resume` 时就从这里续上。
- `onTermExit`：照常更新元数据（host 对未 attach 的终端也会推 `term_exit`，见 `terminals_test.go` 第 176 行），让主窗口的状态栏和左栏计数保持正确。
- `onConnection` 变回 ready：只做 `termList` 对账，不 attach。
- `refitEntry`：不发 `term_resize`（PTY 尺寸只归当前主人）。
- `create` / `kill` / `close` / `open`：挂起期间不会被调用（主窗口不渲染 `TerminalDock`），保险起见拒绝。
- 收到 `terminals_changed` 时，对该工作区跑一次只对账、不 attach 的 sync，更新计数。

`resume` 时 `doSync` 已有的逻辑正好够用：host 已经关掉的终端会被 drop，独立窗口里新建的会被 add 并从 0 attach，留下来的从 `lastSeq` attach。如果 ring 已经被覆盖，就由现有的 `gap` 提示「中间有输出被跳过」。

## 6. 请求编号加窗口前缀

`HostClientOptions` 增加 `requestIdPrefix?: string`，生成方式改为：

```ts
const req = `${this.requestIdPrefix}${this.counter}`;   // 默认前缀 'r'，测试行为不变
```

`registry.ts` 的窗口实例按窗口传前缀：主窗口传 `'m-'`，独立窗口传 `'d-'`。再拼一段每次加载随机生成的 4 位后缀（如 `'d-x7k2-'`），这样独立窗口重开后也不会和上一个实例残留的请求撞号。`onResult` 已经会丢弃不认识的编号，不用改。

host 侧把 `req` 当不透明字符串原样回传（`internal/workspace/host/host.go` 第 369–374 行用 `protocol.String` 读出再写回）。实现前要确认 Go 侧没有长度或字符集校验。

## 7. Rust 侧

新增模块 `src-tauri/src/dock_window.rs`，并在 `lib.rs` 注册命令：

| 命令 | 说明 |
| --- | --- |
| `dock_window_open(rect: Option<Rect>)` | 已存在就聚焦并返回；否则用 `WebviewWindowBuilder::new(app, "dock", WebviewUrl::App("dock.html".into()))` 创建：`decorations(false)`、`min_inner_size(360, 420)`、`visible(false)`、`drag_and_drop` 默认开、标题 `tudouni-aigo · Workspace`；按 rect 或默认位置摆放；`window_theme::correct_window_colour` 修正背景色后 `show` |
| `dock_window_focus()` | `show` + `unminimize` + `set_focus` |
| `dock_window_focus_main()` | 同上，作用于 `main`（主窗口在托盘时也能拉回来；D4 选完回主窗口用） |
| `dock_window_close()` | `destroy`（不走 `close`，避免再次触发 CloseRequested） |
| `dock_context_set(payload: serde_json::Value)` | 存进 `Mutex<Option<Value>>`（`app.manage`），再 `emit_to("dock", "dock://context", payload)` |
| `dock_context_get() -> Option<Value>` | 独立窗口启动时拉取 |

其他改动：

- `window_close.rs`：
  - `on_close_requested` 对 `dock` 标签执行 `prevent_close`，通知前端走 X 流程，并启动 3 秒的兜底销毁（4.3）；`Destroyed` 事件里 `emit_to("main", "dock://window-gone")`。
  - `finish_close`（「关闭」选项）和 `window_destroy`（`/exit`）先销毁 `dock`，再销毁 `main`（D5：真正退出时才关）。
  - 「最小化到托盘」（`CloseChoice::Minimize`）只 `hide` 主窗口，不碰 `dock`（D5）。
- `tray.rs`：`tray-quit` 同样先销毁 `dock`。「显示」只恢复主窗口。
- `capabilities/default.json`：`"windows": ["main", "dock"]`。独立窗口用到的标题栏、拖拽、关闭、opener、dialog（Explorer 下载）权限和主窗口一样，所以共用一份 capability。独立窗口加载的是同一份本地前端包，没有引入外部内容。
- `dock_context` 在 Rust 内存里会保存远程 target（可能含 SSH 密码），不落盘，与主窗口 JS 内存里本来就有的那份同级。
- 主窗口被 `destroy` 后，应用随最后一个窗口关闭而退出，`RunEvent::Exit` 里已有的 `shutdown_all_blocking` 照常收掉 host。

## 8. 前端改动清单

**新增**

| 文件 | 内容 |
| --- | --- |
| `dock.html` | 第二个 Vite 入口（同 `splash.html` 的做法），挂载 `src/dock/main.tsx` |
| `src/dock/main.tsx` | 标记 `isDockWindow`、样式、拉取上下文、监听 `dock://context` 和 `window://close-requested`、注册窗口移动或缩放回报、渲染 `DockApp` |
| `src/dock/DockApp.tsx` | `DockTitleBar` + `WorkspaceDock`（`layout` 由窗口宽度经 `dockColumns` 得出，`placement: 'docked'`）+ `ErrorBoundary` + Tooltip Provider；系统主题、字号；精简版全局键（外侧栏快捷键、终端焦点路由、屏蔽刷新键）；只服务文件树的系统拖放监听 |
| `src/dock/DockTitleBar.tsx` | 复用 `.titlebar` / `.wincontrols` 样式：Logo、标题（工作区名）、「停靠回主窗口」、最小化、最大化、关闭（X 走 4.3） |
| `src/dock/bridge.ts` | 两端共用：载荷类型、`isDockWindow()`、`sendToMain()`、主窗口侧的 `installDockBridge()`（在 `main.tsx` 调用，store 订阅 + 事件监听，全部在 React 之外） |

**修改**

| 文件 | 改动 |
| --- | --- |
| `vite.config.*` | `build.rollupOptions.input` 加 `dock.html`（先核对 `splash.html` 是怎么接入的，沿用同一方式） |
| `src/main.tsx` | 调用 `installDockBridge()` |
| `src/App.tsx` | `useDockWindowGrowth(dockOpen && !dockDetached, …)`；独立时不渲染 `DockColumn`，不让右栏让位 |
| `state/prefs.ts` | `dockDetached`、`dockWindowRect` 的读取校验与写回 |
| `state/storeShape.ts`、`store.ts` | 新字段 `dockDetached`、`dockWindowRect`、`dockContext`；新动作 `popOutDock()`、`dockIn()` |
| `state/slices/workspaceDock.ts` | §4.5 的分流；`setWindow` / `patchWorkspace` 在独立窗口里改为发补丁 |
| `state/workspaceDock/selectors.ts`、`workspaceHost/target.ts` | `dockContext` 优先（§3.3） |
| `workspaceHost/client.ts`、`registry.ts` | 请求编号前缀（§6） |
| `workspaceHost/terminalHostManager.ts` | `suspend` / `resume` / `detachAll`（§5） |
| `components/dock/WorkspaceDock.tsx` | 头部加「在独立窗口中打开」按钮（贴靠时显示）；独立窗口里隐藏头部的 X（关闭由标题栏负责） |
| `components/dock/dockActions.ts` | `insertPathIntoComposer` / `attachWorkspaceFile` 在独立窗口里转发 |
| `components/dock/explorer/ExplorerNavigator.tsx` | pick 完成在独立窗口里转发（§4.6） |
| `components/dock/explorer/dragFile.ts` | 独立窗口里不启动拖拽（跨窗口拖不了，见 §9） |
| `components/dock/DockToggle.tsx` | 独立时按钮表示「显示 / 关闭独立窗口」，文案相应调整 |
| `components/chrome/StatusBar.tsx` | `dockTermShown` 在独立时取上下文里的 `termVisible`；终端计数仍读主窗口的 `terminalHosts`（挂起期间靠 `term_exit` + `terminals_changed` 保持准确） |
| `i18n/index.ts`、`zh-part-5.ts` | 新文案：`dock.popOut`「在独立窗口中打开」、`dock.dockIn`「停靠回主窗口」、`dock.window.title`、`dock.toggle.focus`「显示工作区窗口」等，中英都要有 |
| `styles/components/dock.css` | 独立窗口根布局：`.dock-window`（标题栏 + `.dock` 占满剩余高度） |

## 9. 已知限制

- **从文件树拖文件到输入框只在贴靠模式下可用**。拖拽是单窗口内的指针事件模拟（`dragFile.ts`），跨不了窗口，而 WebView2 在 `dragDropEnabled: true` 下也不投递 HTML5 拖放。独立模式下用右键「附加」或「+ 附加文件」代替。
- 从系统拖文件到文件树：独立窗口要单独注册 `onDragDropEvent`，只处理文件树这一个目标，没有输入框分支。
- 独立窗口里按刷新键会被屏蔽。即使发生了重载（例如开发态），也能靠 `dock_context_get` 恢复，终端则从 ring 回放。
- 主窗口在托盘里时，独立窗口发来的 `insert_path` / `attach_file` 仍会写进主窗口的输入框（store 照常更新）。pick 完成时 `dock_window_focus_main` 会把主窗口从托盘拉回来。

## 10. 测试

| 测试文件 | 断言 |
| --- | --- |
| `workspace-host-client.test.ts`（扩展） | 两个不同前缀的 client 共用一个 transport，同号计数下互不认领对方的回包；默认前缀仍是 `r` |
| `terminal-host.test.ts`（扩展） | `suspend` 对已 attach 的终端各发一次 `term_detach`；挂起期间的 output 不写入、不发 resize、`term_exit` 照常更新；`resume` 从 `lastSeq` attach 且不 create；挂起期间 host 上关掉的终端在 resume 后被 drop |
| `dock-state.test.ts`（扩展） | `dockContext` 存在时 `selectActiveWorkspaceKey` / `activeHostTarget` 以它为准 |
| `dock-detach.test.ts`（新增，加入 `tests/run.mjs` 的 `SUITES`） | 独立模式下 slice 的分流（§4.5）；独立窗口里 `persistPrefs` / `saveWorkspaceUi` 不写 localStorage 而是产生补丁；`returning` / `closed` / `window-gone` 三种结局下 `dockOpen` / `dockDetached` 的取值（D9）；`dockDetached` / `dockWindowRect` 的 prefs 校验（坏值回落） |
| `dock-frame.test.ts`（核对） | `App.tsx` 结构改动后仍满足它对外侧栏位置的断言 |
| Rust 单元测试（`dock_window.rs`） | rect 校验：完全在屏外 → 丢弃；部分可见且交集足够 → 保留；小于最小尺寸 → 夹住 |

验证命令（在 `desktop/tudouni-aigo-desktop/` 下）：`npm run typecheck`、`npm test`、`cargo check --manifest-path src-tauri/Cargo.toml`。

手测清单：弹出 / 停靠 / X / Alt+F4 / 主窗口进托盘再恢复 / 切换工作区（含远程）/ 弹出时终端正在输出（不丢、不重复）/ 独立期间新建和关闭终端后停靠回来 / 「+ 附加文件」全程 / 交付物卡片「在文件树中显示」/ 重启恢复位置 / 窗口拖到副屏后拔掉副屏再启动。

## 11. 文档与版本

- `tudouni-aigo/docs/tauri-native-spec.md` 第 112 行：改为「主窗口之外只允许外侧栏独立窗口（`dock`），弹层仍一律 DOM」。
- `docs/design/workspace-dock.md`：§2（展开方向）补独立模式；§9（状态归属）补 §3.2 的单写者表；第 981 行（`window_id + workspace_id`）注明「最多一个独立窗口、独立期间由它编辑、主窗口落盘」这一选择，因而不需要按 window_id 分存；第 1319 行（多窗口终端协作不做）注明终端始终只有一个主人，交接按 §4.1 / §5。
- `multi-session-parallel.md` 第 763 行「不引入多窗口」说的是会话，不动；可加一句指向本文。
- 桌面端版本：新功能，次版本 +1（当前 `8.16.0` → `8.17.0`），用 `npm run version:bump 8.17.0`。仓库根 `VERSION` 不动（`git diff --stat -- '*.go'` 为空）。

## 12. 实施顺序

1. Rust：`dock_window.rs`、capability、`window_close.rs` / `tray.rs` 的退出路径 → `cargo check`。
2. 请求编号前缀 + 测试。
3. `TerminalHostManager` 挂起 / 恢复 + 测试。
4. 状态与偏好：新字段、`dockContext` 选择器、slice 分流、独立窗口不落盘 + 测试。
5. `dock.html` 入口、`DockApp`、标题栏、桥接（`installDockBridge`）。
6. `App.tsx` 与各入口按钮、文案、样式。
7. 跨窗口动作：pick、插入或附加、reveal、关闭工作区。
8. 启动恢复与 rect 校验。
9. 全量前端测试、typecheck、cargo check、手测清单；更新文档；升桌面端版本。

## 13. 实施前要先确认的点

1. `vite.config` 里 `splash.html` 的接入方式，`dock.html` 照搬。
2. Go host 对 `req` 有没有长度或字符集校验（§6）。
3. `WebviewUrl::App("dock.html")` 在 dev（`devUrl` 代理）和打包后都能正确解析。tauri 2.12.3 的 `manager/webview.rs` 第 469 行起是用 `url.join(path)` 拼接，预期没问题，需要实测一次。
4. 主窗口隐藏时，`listen` 回调和 store 订阅能否及时执行（splash 的实测只覆盖了 effect）。如果有延迟，`insert_path` 这类消息要在主窗口重新显示时补处理，方案上允许，因为它们只改 store。

## 14. 实现备注（与方案的出入）

- **开关窗口由主窗口桥接统一推导**：`src/dock/bridge.ts` 订阅 store，按 `dockOpen && dockDetached && isBootSettled()` 决定开或关独立窗口。slice 的动作只改状态，不直接开关窗口。启动恢复（§4.7）也走这一条路。
- **独立窗口的关闭请求用 `dock://close-requested`**，不用 `window://close-requested`。JS 的 `listen` 订阅目标是 `Any`，tauri 2 的 `emit_to` 只做过滤，复用同名事件会让主窗口弹出退出确认框。
- **上下文分节带修订号**（`src/dock/context.ts`）：分 workspace / look / dock / workspaceUi / pick 五节，主窗口自己改了哪节才把哪节的修订号 +1。独立窗口只应用修订号变了的节，所以途中交错的快照不会回滚它自己的编辑。reveal、close、workspace_closed 是一次性命令，带递增 id。窗口新开时用 `cmdBase` 过滤掉旧命令。
- `dock_context_set` 多了 `push` 参数：主窗口应用完独立窗口发来的补丁后，只刷新 Rust 里存的副本，不回推。
- `pick_cancel` 改成 `{ t: 'pick_end', done }`：选完和取消都要清掉主窗口的 `dockPick`，`done` 为真时再把焦点拉回主窗口。
- `TerminalHostManager` 多了 `markSuspended()`，用于启动时直接进入挂起（那时还没有终端 attach）。
- 请求编号前缀在 `registry.ts` 里按 `location.pathname` 判断（`m-`/`d-` + 4 位随机串）。这个模块求值时入口还没来得及调用 `markDockWindow()`。
- Go host 对 `req` 没有长度或字符集校验（`host.go` 用 `protocol.String` 读出后原样回传），§13.2 已确认。
