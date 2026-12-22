# Track 契约 · 第四部分：引用工作区文件（protocol 28）

状态：已实现（runtime 8.6.0，桌面端 9.7.0）。前三部分见 `track-contract.md`、`track-contract-2.md`、`track-contract-3.md`。

## 1. 问题

`files/` 里放的是**副本**。工作区内的设计文档被复制进 Track 之后，原文件改了，副本不会跟着变，模型读到的是旧内容。

## 2. 决定

- 工作区**内**的文件按路径**引用**，记在 `<track>/refs.json`；工作区**外**的文件继续复制进 `files/`，因为文件工具读不了区外路径，引用了也没用。
- 引用是 runtime 管理的一条记录，**不用 symlink**。`scan.go` / `store.go` 有意不跟随链接，这条规则不能为引用破例。
- runtime 只 **stat** 被引用的文件，**不读内容、不注入正文**。清单里列出路径，模型用 `read_file` 等工具按需读取，所以读到的永远是当前内容，也照常受工作区边界约束。
- 引用路径不能落在 `.tudouni/` 下：那里是 control plane，不是项目文件。
- `refs.json` 单独成文件，不放进 `track.json`。旧 runtime 重写 `track.json` 时会丢掉未知字段，引用要是放在里面会跟着丢失。

## 3. `refs.json`

```json
{ "schema": 1, "refs": [ { "path": "docs/design/track-contract-3.md", "added_at_ms": 1797903500739 } ] }
```

- `path`：相对工作区根，正斜杠，不允许出现空段、`.`、`..`、盘符或控制字符，不能以 `.tudouni/` 开头（大小写不敏感）。
- 文件不存在表示没有引用。文件读不了（JSON 坏、schema 不对、路径不合规）时，`problems` 里加一条 `path = refs.json, code = unreadable`，引用按空处理，**Track 本身不算 broken，也不扣下正文**。这种状态下 `add_ref` / `remove_ref` 一律回 `broken`，不重写，避免覆盖人手里还能修好的文件。
- 上限 `MaxRefFiles = 100`。超出时按「超限」处理，与 `files/` 超过 `MaxListedFiles` 同一条规则。
- 写入：在 Track 锁下「读 → 改 → 临时文件 + rename」。

## 4. 注入

在「可按需读取的文件」之后、免责声明之前加一节：

```
### 引用的工作区文件

以下路径相对于**工作区根目录**（不是 Track 根目录），按需用文件工具直接读取，读到的就是当前内容。

- docs/design/track-contract-3.md（15 KB）
- docs/old.md：引用失效，文件已不存在或不是普通文件
```

文件失效时：清单里写明，`problems` 加一条 `code = missing`。**不扣下正文**：一条失效的引用只影响它自己。

缓存指纹包含 `refs.json` 的 stat 和每个被引用文件的 stat，所以原文件一改，大小就会跟着变。

## 5. 协议

- `track_action.action` 新增 `add_ref` / `remove_ref`，参数是 `track_id` + `path`。
  - `add_ref`：文件当前必须存在且是普通文件，否则回 `bad_path`；已经引用过的视为成功、不做改动；超过上限回 `too_many`；archived 回 `bad_state`。
  - `remove_ref`：只删引用，**不碰文件**；没有这条引用也视为成功。
  - 回答形状与生命周期动词一致：`changed: {track_id, action, path}` + `detail`。
- `TrackDetail.ref_files: [{path, size, mtime_ms, missing}]`，按路径字典序。
- 新错误码 `bad_path`、`too_many`；新 problem 码 `missing`。
- 低于 28 的 runtime 对新动作回 `unknown_action`，也不发 `ref_files`。

## 6. 桌面端

- Reference files 的「上传」按钮：选中的文件如果在工作区内（而且不在 `.tudouni/` 下），就发 `add_ref`；其余文件照旧复制进 `files/`。runtime 低于 28 或者是远程工作区时，全部复制。
- 引用的文件画在 Reference files 树的下方，带链接图标；失效的标「已失效」；行尾按钮是「移除引用（不删除文件）」。
- 拖放进 Track 的文件仍走复制（拖放的目标是 Track 里的具体文件夹）。
