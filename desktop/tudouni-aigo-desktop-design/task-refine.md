# Task Refine — 基于 Run 历史优化任务的设计方案

## 1. 功能定位

Task 是**模板**：一个名字、一段 prompt、一个工作区、可选模型。同一个 Task 被 Run 多次之后，反复出现的坑——同样的登录态失效、同样的绕路、同样的用户纠正——每次都要重新踩一遍。Task Refine 解决的就是这件事：**基于一个 Task 自己的 run 历史，提出改进其 prompt 的候选，经用户逐条选择后应用**。

它和 Workspace Learning（见 `workspace-learn.md`）是**同一个思想在不同落点上**：

| | Workspace Learning | Task Refine |
|---|---|---|
| 证据范围 | 工作区全量（非归档）会话 | 单个 Task 的 run 历史对应的会话 |
| 证据结构 | 平铺的会话库 | **同题多答**：同一 prompt 被多次执行的对照 |
| 产出落点 | AGENTS.md / Skill / Script / Document | **仅 Task prompt** |
| 入口 | 左侧栏「Learn workspace」 | Task 面板的单条任务 |

结论先行，避免理解成两个并列功能：

> **一个引擎，两个 scope，两个互不重叠的落点。** Task Refine 不是新的学习引擎，它复用学习的会话形态、候选-选择-落地流程和提示词纪律，但**只产一种候选：Task prompt**。Workspace Learning 产出 AGENTS.md / Skill / Script / Document，Task Refine 产 prompt——两者的落点集合不相交，泛化经验永远只走学习。入口挂在 Task 上（因为只有那里拿得到「同题多答」的对照关系）。

为什么不把学习面板加个「按 Task 筛选」：学习面板不知道哪些会话属于同一个 Task、哪些 run 用的是旧 prompt。这个归属关系只存在于 Task 的 run 历史里。

## 2. 核心架构原则

### 2.1 Refine 就是一个普通会话，第一条消息是 Refine 提示词

与学习完全同构：提交后在当前工作区起一条**普通新会话**，把填好参数的 Refine 提示词作为第一条消息发出，由现有 Runtime 驱动。**零协议变更**，不新增会话类型，运行时不知道「task」这个词。

会话桶上同样保留本地 `refine` 标记，仅用于界面辨认（学习会话有 `learning`，Refine 会话有 `refine`），不进协议、不持久化。

### 2.2 Refine 只产一种候选：Task prompt

Refine 的候选类型**有且只有 Task prompt**——修改该 Task 的 prompt。泛化资产（AGENTS.md / Skill / Script / Document）是 Workspace Learning 的专属落点，Refine 不产、不碰，两者的产出集合互不重叠。

为什么 Refine 不能顺带产 Skill / AGENTS.md 候选，即使坑是「可泛化的」：

1. **证据资格不够。** Refine 只读这一个 Task 的 run 历史。从「这个 Task 三次都在登录态上卡」推出「ego-browser 登录态会过期」是一条跨 Task 的通用规则——同一坑在别的 Task 或普通会话里是否成立，Refine Agent 根本看不见。用单 Task 的窄证据产出泛化候选，等于把学习模板「多案例支持才算经验」的证据标准在另一条路径上悄悄降低了。
2. **同一坑会出现两份候选。** 学习扫全量会话也会把同一坑识别为 Skill 候选——两条路径、不同证据、不同措辞，用户要审两遍还得分辨哪条更对。
3. **边界裁决会失控。** 一旦 Refine 能产 Skill，「这个坑算 Task 专属还是泛化」就变成 Refine 每次要做的裁决，而这个裁决本该只属于学习。

但分类判断本身仍然要做，用途是**决定什么不进 prompt**：

> 一个坑要么是 Task 专属的路径知识（「Perf 排行在第二个 tab，图表要等渲染完才能抓」→ 进 prompt），要么是可泛化的经验（「ego-browser 登录态会过期」→ **不进 prompt，写进报告的「观察」一节**，注明「建议在 Learn workspace 里处理」）。

可泛化的发现不丢弃：报告里列出症状与证据，给用户一个去发起学习的锚点。但它不生成候选、不进 ask_user、不走落地流程——没有证据资格的东西不配「候选」的待遇。这也是防止 prompt 越塞越长的主要机制。

### 2.3 候选先交付，应用由用户选择触发

与学习同一套流程：Agent 以最终回答交付报告 + 候选，然后用 `ask_user` 询问哪些落地（每个候选一个选项，外加「都不落地」）。候选只有一种——Task prompt：

- 选中的 **Task prompt 候选** → 前端 `upsertTask` 写入新 prompt（`updatedAtMs` 更新，`createdAtMs` 不变）。

Refine 会话不直接改桌面端的持久层（`~/.tudouni/desktop.json`，Agent 的文件工具被锁在工作区里，摸不到）；prompt 的应用发生在会话结束后由**前端**完成——用户选完，界面拿到选中项，调用 `upsertTask`。这是与学习落地唯一的机械差异，且对用户不可见：都是「选了才生效、不选不动」。

### 2.4 历史必须冻得住 prompt：`TaskRunLink` 增加 prompt 快照

**这是功能的前置条件，不是可选优化。** 一旦 prompt 会随 Refine 演变，「哪几轮 run 是旧 prompt 跑的」就分不清，证据对比失去意义——Agent 会把新 prompt 引入的坑算到旧 prompt 头上。

`TaskRunLink` 增加可选字段：

```ts
/** A frozen copy of the task's prompt at Run time. The task is editable;
 *  history reflects what *was*, same reason as taskName/model. */
prompt?: string;
```

- 每次 Run 附加 link 时写入当时的 `task.prompt`（无条件冻，prompt 通常很短，不值得做 diff 优化）；
- `isValidTaskRun` 按 `outcome` / `durationMs` 的兼容方式处理：**字段缺失是合法的旧记录**，只校验存在时的类型。旧 run 在提示词里标注为 `prompt: (not recorded)`；
- 提示词中要求 Agent 按 prompt 快照版本给 run 分组，逐版本找问题，而不是把所有 run 当成一次实验的重复。

## 3. 入口与界面

### 3.1 入口位置

Task 面板的每条任务（列表行或详情）上增加 **Refine** 动作。可用性规则：

- 该 Task 至少有一条**已结束**（有 verdict）的 run，否则禁用并提示原因（「没有可供对比的 run 历史」）；
- 该 Task 的工作区是 `active` 或 `local`。**`remote` 的 Task 第一版不支持**：其会话文件在远端，Refine Agent 读不到 JSONL（见 §3.2）；
- Task 是否 `enabled` 不影响 Refine（disabled 的 Task 正是最该被修的）。

### 3.2 证据可达性的硬约束

Refine 会话的 workspace 必须与被 refine 的 Task 的 workspace **一致**，否则 `.tudouni/sessions/` 不是同一份。`active` 工作区的 Task 若其目标工作区不在屏上，第一版不做切换逻辑——入口直接给出「该 Task 绑定的是其他工作区」的提示。`local` 工作区的 Task 同理按其路径处理。

会话文件通道与学习相同：`<workspace>/.tudouni/sessions/<id>.jsonl` 在 workspace 边界内可被普通文件工具读取，`.tudouni/` 的写入被工具层拒绝。

### 3.3 面板提交行为

提交（点 Refine）= 在当前工作区起普通新会话 + 发出 Refine 提示词 + 关闭面板。不做独立配置表单：run 历史与 Task 快照全部由 Task 自身决定，候选类型固定为 Task prompt（§2.2），用户唯一要选的是**证据范围**——复用学习的范围选项，默认「最近 N 次 run」：

- **全部 run**（含旧 prompt 版本，Agent 按快照分组）；
- **最近 N 次**（第一版固定 N=10，可后续开放自定义）；
- 可选勾选：**只对比失败的 run**（`outcome: failed` 的会话 + 最近一次 ok 的作对照）。

可选文本框「补充优化目标」（如「重点看 ego-browser 登录这一步」）并入提示词，与学习的 objectives 同构。

## 4. Refine Agent 的工作过程

提示词约束的方法（与学习模板对应、按 Task 语境改写）：

1. **读 run 历史。** 提示词里已列出每条 run 的：taskName、model、workspaceLabel、startedAtMs、outcome、durationMs、**prompt 快照**、会话文件路径。不自己枚举。
2. **按 prompt 版本分组对照。** 同版本内找重复出现的失败点、绕路、重试、用户纠正；跨版本判断哪些问题是旧 prompt 的、哪些是新 prompt 引入的。
3. **深读会话记录。** link 的 `outcome` 只是线索——「成功但绕了远路」和「被用户纠正后才做对」恰恰不在 verdict 里，只在 JSONL 里。逐条用搜索定位、按区间读取，不整文件读入。
4. **两层分类。** 每个发现判断：Task 专属（→ Task prompt 候选）还是可泛化（→ 报告的「观察」一节，不进候选），依据是「换掉这个 Task 的其他会话是否也会踩」，不是凭感觉。这个分类的唯一用途是**挡在 prompt 门口**（§2.2）。
5. **生成最小修改。** Task prompt 候选给**完整的新 prompt 文本**（prompt 是整体，增量 diff 对模板文本不可靠），附改动点说明；只改 prompt，不碰任何工作区资产文件。
6. **报告 + ask_user 落地。** 与学习同构（§5）。

排除学习循环：本次 Refine 会话自身、之前 Refine/学习会话的总结，都不是独立证据（沿用学习模板的对应约束）。

## 5. 候选质量与报告

每项候选（不分类型）必须包含：类型与落点（Task prompt 写清是「替换该 Task 的 prompt」）；改动理由与预期价值；**可追溯证据**（哪条 run、会话文件哪一段）；置信度；适用范围与风险；完整候选内容。

Task prompt 候选额外要求：

- 附当前 prompt 全文，让差异可见；
- 说明每个改动对应哪条 run 的哪个坑；
- 不得把可泛化经验塞进 prompt——那是观察，不是候选。

报告额外包含**「观察」一节**：列出被判定为可泛化的发现（症状 + 证据 run），注明「建议在 Learn workspace 里处理」——这是给用户的锚点，不生成候选、不进 ask_user。

报告如实说明：实际对比的 run 数与指定范围的差异（缺会话文件、远端工作区等）；没发现问题时返回无候选报告是**有效结果**，不得为产出而降证据标准。

## 6. 改动清单

| 位置 | 改动 |
|---|---|
| `src/task/tasks.ts` | `TaskRunLink` 加 `prompt?: string`；`isValidTaskRun` 兼容校验（缺失合法、存在须 string） |
| `src/state/store.ts` | run 附加 link 时写入 prompt 快照；新增 `refineTask(taskId, scope, objectives)` action：起会话 + 发提示词，复用 `startLearning` 的机械 |
| `src/learn/` | 新增 `refineTemplate.ts`：scope 参数化（Task run 列表渲染）+ Refine 提示词正文。独立文件而非往学习模板里塞 if 分支——两种语境的方法段落差异大，合体会让任一处的 typo 代价翻倍 |
| `src/components`（Task 面板） | 每行/详情加 Refine 动作与可用性提示；提交后 Refine 会话桶带 `refine` 本地标记 |
| `src/i18n/index.ts` | 入口、提示、范围选项、标记文案 |

**不改**：协议、运行时、`internal/` 任何 Go 代码、桌面端持久层的既有结构（Task 记录本身形状不变，只动 run link；2026-10-28 起用户数据存 `~/.tudouni/desktop.json`，窗口 UI 状态留 `aigo.prefs`）。

## 7. 第一版验收标准

1. 对一条有 ≥1 次已结束 run、绑定当前（或 local）工作区的 Task，Task 面板出现可用的 Refine 动作；不满足时禁用并说明原因。
2. 点击后在当前工作区创建普通会话，第一条消息是填好 run 历史与 prompt 快照的 Refine 提示词；会话列表可辨认。
3. 该会话的每条新 run link 都带 prompt 快照；旧记录（无快照）不被 `isValidTaskRun` 丢弃，提示词中标注为 `prompt: (not recorded)`。
4. Agent 能按 prompt 版本分组对比 run，深读会话 JSONL 定位重复的坑，并在报告里给出可追溯证据。
5. 候选只有一种：Task prompt（含当前 prompt 全文对照）；ask_user 逐项询问；可泛化的发现只出现在报告的「观察」一节，不生成候选。
6. 用户选中 Task prompt 候选后，前端 `upsertTask` 生效，Task 的 `createdAtMs` 不变；未选中不写入；Refine 会话不修改任何工作区资产文件。
7. 无坑可修时，无候选报告即完成，Task 不被改动。
8. `remote` 工作区的 Task 不出现可用入口。

## 8. 核心设计结论

Task Refine 的差异化内容全部在**提示词与证据结构**里：run 历史提供「同题多答」的对照关系（学习拿不到），prompt 快照让跨版本归因成为可能（没有它整个功能的地基是空的），两层分类判断保证可泛化的坑不困死在单个 prompt 里（它进「观察」，泛化资产的产出权只属于学习）。引擎、审核、落地机械零新增，候选集合与学习不相交——这正是它应该做成学习的一种 scope、而不是第四个并列功能的依据。
