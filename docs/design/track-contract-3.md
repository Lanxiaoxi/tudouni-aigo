# Track 实施契约 · 第三部分：会话历史

`track-contract-2.md` 的增补。Track 原有两部分上下文：`context/`（全文注入）和 `files/`（只列清单）。本文加第三部分 `sessions/`：同一 Track 内其他会话的目录与交接摘要。三部分**各自独立**，上限、预算、超限处理互不套用。

与 `track.md` 的冲突：`track.md` 第 34 行「不共享彼此的对话历史」和第 720 行的验收用例要随本文修订为「不共享原始对话历史，共享会话目录和用户触发生成的交接摘要」。

## 1. 存储

```
<workspace>/.tudouni/tracks/<id>/
  track.json
  context/     第一部分（不变）
  files/       第二部分（不变）
  sessions/    第三部分：交接摘要，一个会话一份
    <session-id>.md
```

- `sessions/` 在 Create 时不创建，第一次生成摘要时由 runtime 创建。
- 文件名必须是 `<合法 session id>.md`，其他名字列为 problem（`bad_name`），不注入。
- 文件第一行是 runtime 写的元信息注释，其后是正文：

  ```
  <!-- tudouni-session-summary {"schema":1,"session_id":"…","title":"…","generated_at_ms":…,"messages":42,"body_sha256":"…"} -->
  <正文>
  ```

  - `messages`：生成时会话的消息数，用来判断摘要是否过期。
  - `body_sha256`：生成时正文（第一行之后的全部字节）的哈希。当前正文算出来的哈希不一致，就认定**人改过**（`edited`）。
  - 第一行缺失或解析不了：按人写的处理（`edited: true`，`messages` 未知），照常注入。
- **成员关系仍然只看会话 metadata 的 `track` 键**（contract-2 第 3 节）。`sessions/` 里有文件不代表会话属于这个 Track。

### 1.1 注入开关

`track.json` 新增字段 `history_injection: bool`，控制第三部分是否注入成员会话：

- **字段缺失读作 `false`（关）**。Create 新建的 Track 显式写 `true`。
- 取缺失为关是 fail-closed 的选择：旧版 runtime 的 `Track` 结构体不认识这个字段，它改写 `track.json`（rename、pause 等）时会把字段丢掉。缺失读作关，丢字段的结果是「历史不再注入」，而不是用户关掉的开关被悄悄打开。代价是本功能上线前建的 Track 默认关，要用户手动打开一次。
- 开关只管**注入**。关闭时：注入段里没有第三部分；`summarize_session` 照常可用；`detail.session_files` 照常列出（`injected` 全为 `false`），桌面端照常显示和编辑摘要。
- 改开关走 `track.json` 的写锁（contract-2 第 1 节），并更新 `updated_at_ms`。`track.json` 本来就在缓存指纹里，所以改完下一次请求就生效，正在跑的一轮不受影响。

## 2. 上限（`internal/track/limits.go` 新增一组，桌面端镜像）

| 常量 | 值 | 说明 |
| --- | --- | --- |
| `HistoryTokenBudget` | 8000 | 第三部分渲染后的估算 token 上限，与 `InjectionTokenBudget` 分开计 |
| `MaxListedSessions` | 50 | 目录最多列多少个成员会话 |
| `MaxSessionSummaryBytes` | 32768（32 KiB） | 单份摘要文件上限，超了不注入正文，只留目录行 |
| `MaxSessionFiles` | 200 | `sessions/` 最多看多少个文件，超出的不读，列 problem |
| `SummaryTargetRunes` | 800 | 写进提示词的目标长度（「不超过 800 字」），runtime 不截断生成结果 |

估算方式沿用 `internal/context.EstimateTokens`。

取值理由：8000 是第一部分预算的一半，按每份摘要约 500 token 估，能放下最近十几份摘要外加 50 行目录；800 字的中文摘要约 500～800 token。

**超限不整体放弃，按条退化**：

1. 目录行优先。成员会话按最近活跃时间倒序，每个一行，最多 `MaxListedSessions` 行，更早的写一行「还有 N 个更早的会话没有列出」。
2. 剩余预算从最近的会话往前放摘要正文。放不下的那份及更早的，只留目录行，并标注「有摘要，因篇幅未注入」。
3. 目录行本身超预算（极端情况）：从最旧的开始删，最后写「还有 N 个更早的会话没有列出」。

第一部分超限时只放弃 `context/` 那一节，**不影响第三部分**；第三部分也不影响前两部分。这一句收窄了 contract-2 第 2 节「本轮不注入任何 Track 正文」的范围，实施时同步改 contract-2。

## 3. 注入段

位置：Track 段内，「可按需读取的文件」之后、末尾免责声明之前。当前会话自己不列。以下两种情况整节省略，不写说明行：`history_injection` 为 `false`；没有其他成员会话。

```
### 本 Track 的历史会话

以下是本 Track 中其他会话的目录，按最近活跃排序；带正文的是用户为该会话生成的交接摘要。

#### <标题>（<session-id>，最近活跃 2026-05-10 14:20，42 条消息）
（摘要截至第 40 条消息，之后会话仍有更新。）        ← 只在过期时出现
<摘要正文>

#### <标题>（…）
<摘要正文>

- <标题>（<session-id>，最近活跃 …，12 条消息，没有摘要）
- <标题>（<session-id>，最近活跃 …，30 条消息，有摘要，因篇幅未注入）
- 还有 N 个更早的会话没有列出
```

- 标题：会话 metadata 的 `title`（`state.TitleOf`），没有就用 `state.LoadSummary` 的 `Preview`，都没有写「（未命名）」。标题里的换行压成空格。
- 最近活跃：会话文件 mtime（`SessionStore.FileTimes`）。
- 过期：文件头 `messages` < 会话当前消息数。人改过的摘要（`edited`）不判过期。
- 非成员会话的摘要（会话已移出 Track 或已删除）**不注入**，在 detail 里列为 `orphan`，由人决定删留。
- 子会话（`IsChildSessionID`）不进目录。
- archived / missing / broken 的 Track：沿用 contract-2，只写一行，第三部分也不出现。

v1 不提供读取其他会话原始对话的工具。目录行的作用是让模型知道有哪些会话；需要细节时，由用户为那个会话生成摘要。

### 缓存

指纹在 contract-2 第 6 节的基础上增加两项：

- `sessions/` 下每个文件的 (path, size, mtime)；
- 会话存储里每个会话文件的 (id, size, mtime)。只有 stat 变了的会话才重新读 metadata 判断成员关系。

「mtime 距今不足 2.5 秒不进缓存」的规则同样适用。

## 4. 生成摘要：`summarize_session`

### 入站

```json
{"v":1,"t":"track_action","action":"summarize_session",
 "track_id":"tr-…","session_id":"…","force":false,"request_id":"…"}
```

`session_id` 和 `force` 是本动作新增的字段，其他 action 忽略它们。可以为 Track 里任意一个成员会话生成，包括当前会话。注入开关关闭时也可以生成。

### 流程

1. **校验**：Track 存在且为 active 或 paused（否则 `bad_state` / `not_found` / `broken`）；`session_id` 合法且不是子会话（`bad_request`）；会话存在，metadata 的 `track.id` 等于 `track_id`（`not_member`）。
2. **防重**：取 `.tudouni/tracks/.locks/<track-id>.summary.<session-id>.lock`（OS 排他锁，非阻塞），拿不到回 `busy`。生成全程持有，写盘后释放。
3. **忙碌检查**：非阻塞地尝试取目标会话的轮次锁（第 5 节），拿不到回 `busy`。拿到后**立即释放**，只确认「这一刻没有在跑」，不在生成期间挡住目标会话开始新一轮。
4. **覆盖检查**：已有摘要且 `edited` 为真、`force` 不为真时，回 `edited`，不调用模型。
5. **读快照**：`SessionStore.Load(session_id)` 只读加载。`Load` 会跳过写了一半的行，并发追加时读到的是稍旧但完整的快照。消息数为 0 或没有用户消息时回 `empty`。
6. **组装输入**：
   - 会话压缩过（`context.LoadCompaction(metadata)`）：压缩摘要正文（`SummaryText`，从目标会话的 artifact 目录读）+ `DigestMessages(messages, 已折叠数, nil, limit)`；
   - 没压缩过：`DigestMessages(messages, 0, nil, limit)`；
   - `limit = DigestLimit(<发起方当前模型的 budget>, <提示词和压缩摘要的长度>)`。
7. **调用模型**：用**发起请求的 runtime 当前配置的模型**。system 是 `prompts/track-handoff.md`，不给工具、不流式输出，重试走 `CallWithRetry`（照 `agent.generateSummary` 的做法）。没有可用模型回 `no_model`；重试用尽仍失败回 `model`，`message` 带原因；返回为空也回 `model`。
8. **写盘**：组装文件头（`messages` 取第 5 步快照的消息数，`title` 取当时的标题）和正文，临时文件 + rename 写到 `sessions/<session-id>.md`。失败回 `io`。
9. **记账**：用量记进账本（用途标 `track_summary`）；审计事件 `track_session_summarized` 写进**发起方**会话的日志。目标会话的消息、metadata、checkpoint、artifact **一律不写**。
10. **回答**：`ui(track)`，`changed: {track_id, action: "summarize_session", session_id}`，`detail` 是该 Track。

### 异步

生成要等几秒到几十秒，**不能阻塞入站消息循环**。handler 同步做完第 1～4 步（失败立即回答），之后起 goroutine 执行，结束时发唯一一条回答（成功或带 `error`），靠 `request_id` 对应请求。

发起方 runtime 被卸载或进程退出时，进行中的生成直接丢弃：临时文件不 rename，不会有半份摘要落盘。桌面端等待 180 秒仍无回答，按失败处理。

### `prompts/track-handoff.md` 的要求

写给**同一 Track 里另一个会话的模型**看，不是写给用户，也不是给本会话续接用的：

- 依次写：这个会话要解决什么、做出的决定和理由、确认过的约束和事实、完成到哪一步、遗留问题和下一步；
- 写具体的文件路径、命令、数值，不写过程叙述；
- 没有内容的小节省略，不写「无」；
- 不超过 `SummaryTargetRunes` 字，用会话的主要语言写。

## 5. 会话轮次锁（新机制）

现在没有跨进程判断「某会话正在跑一轮」的手段，新增：

- 路径：`<workspace>/.tudouni/sessions/.locks/<session-id>.lock`；
- runtime 开始一轮（含 goal 自动续行的一轮）时，非阻塞取 OS 排他锁，这一轮结束时释放。锁文件从不删除（与 Track 锁同理）；
- 取锁失败（极少见：另一个进程挂着同一会话）**不阻止这一轮**，只记一条审计。这把锁只回答「忙不忙」，不承担互斥职责；
- 崩溃时内核释放锁，不存在陈旧锁。

实施时要核实：`SessionStore.ListIDs` 和 `ListParentIDs` 不会把 `.locks/` 当成会话。

## 6. 协议（`PROTOCOL = 27`）

当前 `internal/protocol/messages.go` 里是 26（context browser），本文升到 27。

### `error.code` 新增

| code | 含义 |
| --- | --- |
| `busy` | 目标会话正在跑一轮，或者同一会话的摘要正在生成 |
| `edited` | 已有摘要被人改过，需带 `force: true` 重发 |
| `not_member` | 会话不属于这个 Track |
| `empty` | 会话还没有可总结的内容 |
| `no_model` | 发起方没有可用的模型 |
| `model` | 模型调用失败或返回为空 |

### `track_action` 新增两个动作

| action | 需要 | 说明 |
| --- | --- | --- |
| `enable_history` | `track_id` | 把 `history_injection` 设为 `true` |
| `disable_history` | `track_id` | 把 `history_injection` 设为 `false` |

只在 active / paused 下允许，archived 回 `bad_state`。值没有变化也回成功（幂等），但不改写 `track.json`。成功后的回答和其他生命周期动作一样：`changed: {track_id, action}`，`detail` 是该 Track。

用两个动作而不是一个带布尔参数的 `set_history`，是为了沿用现有的 `track_action` 形状（只有 `action` / `track_id` / `title`），不再为一个开关加字段。

### `TrackSummary` 新增

```
history_injection: bool, session_file_count, session_bytes
```

### `TrackDetail` 新增

```
session_files: [{
  path: "sessions/<id>.md", session_id, size, mtime_ms,
  generated_at_ms (0 表示未知), messages (-1 表示未知),
  edited: bool, stale: bool, member: bool, injected: bool,
  problem: ""            // bad_name | too_large | orphan | unreadable | too_many
}],
history_budget: {used, limit, estimated: true, over: bool}
```

`injection_text` 照旧是成员会话本轮实际看到的整段原文，含第三部分。`problems` 同样收录 `sessions/` 的问题，`path` 以 `sessions/` 开头以便区分。

Additive：低于 27 的 runtime 不认 `summarize_session`（回 `unknown_action`），也不发新字段。桌面端按协议号控制入口，缺失的字段按空处理。

## 7. 桌面端

- 「会话历史」栏顶部放注入开关「注入到成员会话」，读 `history_injection`，切换时发 `enable_history` / `disable_history`。关闭时这一栏照常显示和操作，摘要状态统一显示为「未注入（已关闭）」；预算条置灰。低于 27 的 runtime 不显示开关。
- Track 详情页新增第三栏「会话历史」：每个成员会话一行，显示标题、最近活跃、摘要状态（无 / 有 / 过期 / 已手改 / 未注入），操作有「生成摘要」「重新生成」「查看/编辑」「删除摘要」。孤儿摘要单独列出，只能查看和删除。
- 会话自己的界面里也放一个「生成交接摘要」入口，等价于对当前会话发 `summarize_session`。
- 收到 `edited`：弹确认框「这份摘要被手动改过，重新生成会覆盖」，确认后带 `force: true` 重发。
- 收到 `busy`：提示「会话正在运行，结束后再试」，不自动重试。
- 编辑和删除摘要走已有的 `fs_*`，contract-2 第 8 节的路径白名单增加 `.tudouni/tracks/<id>/sessions/`。人编辑后哈希对不上，自然变成 `edited`。
- `summarize_session` 由当前挂载的 runtime 发起，用它的模型；没有活着的会话时入口置灰。

## 8. 版本

- `PROTOCOL` 26 → 27；仓库根 `VERSION` 次版本 +1（新动作、新字段、新机制）。
- 桌面端次版本 +1（`npm run version:bump`）。
- 动了 `internal/protocol`、`internal/runtime`，跑全量 `make test`。

## 9. 测试要点

- 注入：顺序按最近活跃；当前会话、子会话、非成员不出现；过期提示；预算不足时从旧往新退化成目录行；超过 `MaxListedSessions` 的计数行；第一部分超限时第三部分照常出现，反之亦然。
- 文件头：正常、被手改（哈希不符）、首行缺失、首行损坏、文件超 `MaxSessionSummaryBytes`、文件名不合法。
- `summarize_session`：成功路径写盘且**目标会话文件字节不变**；每个错误码各一例；`force` 覆盖 edited；同一会话并发两次，第二次 `busy`；目标会话持有轮次锁时 `busy`；生成中途进程退出不留文件。
- 轮次锁：一轮结束后释放；进程退出后其他进程能拿到；`ListIDs` 不含 `.locks`。
- 协议：`request_id` 回显；低版本行为；schema conformance 覆盖新字段。
- 缓存：会话 metadata 变化（移出 Track）后下一次请求立即生效。
- 注入开关：新建 Track 为开；`track.json` 缺字段读作关；关闭后下一次请求注入段不含第三部分，但 `detail.session_files` 仍在、`summarize_session` 仍成功；archived 下切换回 `bad_state`；重复设置同一个值不改写文件；不认识该字段的写入（模拟旧 runtime 丢字段）之后读作关。

## 10. 暂不做

- 自动生成摘要（会话结束或空闲时触发）。
- 模型按需读取其他会话的原始对话（需要专门的只读工具和成员校验）。
- 每个会话的「对 Track 不可见」开关。目前用户想隐藏一个会话，就把它移出 Track。
