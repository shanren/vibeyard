# 会话状态 Chip（进行中 / 待处理 / 已完成）设计

日期：2026-12-07
状态：已实现（2026-12-07）
阶段：已实现，计划见 `specs/2026-12-07-session-status-chips-plan.md`
方案选择：**状态入口 = 复用现有 `.status` 文件协议；UI = 标题栏「+新建项目」右侧三颗 chip，点击展开 项目 · 对话 列表**

## 1. 为什么做（意图）

开着二三十个会话时，界面没有任何地方能一眼回答两个问题：**哪些还在跑、哪些已经跑完了等我**。已完成的会话不会叫你 —— 唯一线索是 tab 上那颗小状态点和左侧的未读点，在一堆 tab 里根本看不见。结果是靠来回点开每个 tab 去看，或者干脆漏掉一个已经跑完的会话。

需要的是一个**全局**（跨项目、跨 tab）的汇总视图：三档状态各有多少，点开就能看到具体是哪几个对话，再点一下就切过去。

## 2. 目标 / 非目标 / 反目标

**目标**

1. 标题栏 `+新建项目` 右侧三颗 chip：**进行中**（蓝）、**待处理**（黄/橙）、**已完成**（绿），各带图标与计数。
2. 点 chip 展开菜单，每行 `项目名 · 对话名`，按最近活动排序、按项目分组；点击即 `setActiveProject` + `setActiveSession` 切过去。
3. **六个 provider 全都能报完成**：claude / codex / copilot / gemini 已有 hook，本次补上 **pi** 与 **opencode**。
4. 已完成档是**会减少的**：看过某个已完成会话后它从列表消失（见 §4）。

**非目标**

- 不做 per-provider 原生聊天、不抓 transcript 判断状态。
- 不做本地 HTTP hook server（orca 那条路，见 §6）。
- 不改左侧 Active Sessions 面板行为，不动 launcher / 通知 toast 逻辑。
- 不给 pi / opencode 补 `.events`（Inspector 时间线）—— 只补状态，时间线仍只有 claude/gemini/copilot 有。

**反目标**

- 计数只涨不落的 chip（那只是把问题换个地方摆着）。
- chip 说谎：没拿到完成信号的会话绝不进「已完成」；拿不准就不显示，宁可少显示。
- 扩展/插件安装失败阻塞 spawn，或向用户的 pi / opencode 配置写入非本功能的东西。

## 3. 用户可见行为

```
┌───────────────────────────────────────────────────────────────────────────┐
│ RCode  ⋯  ▤  ＋   ●3 进行中   ◐1 待处理   ✓7 已完成                    ─ □ ✕ │  ← 35px title bar
├───────────────────────────────────────────────────────────────────────────┤
```

点「已完成」：

```
        ┌────────────────────────────────┐
        │ vibeyard · 修 hook 超时        │  ← 点击 → 切到该项目该会话
        │ vibeyard · 打包脚本 review     │
        │ ─────────────────────────────  │  ← 项目分组分隔线
        │ orca · 状态管线调研            │
        └────────────────────────────────┘
```

- chip = 图标 + 数字 + 短标签，颜色用现成 token `--app-status-working` / `--app-status-input`（待处理沿用待权限的橙黄）/ `--app-status-completed`；计数为 0 时整颗 chip 降为 `--vscode-disabledForeground`、用 `aria-disabled`（**不用原生 `disabled`** —— 原生禁用的按钮在 Chromium 里连 tooltip 都不显示）承载不可点语义，tooltip 说明为什么是空的。
- 三颗 chip 常驻（不因 0 而消失），位置稳定；单项目时也在（与 Active Sessions 面板「多项目才显示」的规则不同 —— 那块的目的是避免重复 tab bar，chip 的目的是全局汇总）。
- 菜单最多 50 行，超出底部一行 `还有 N 个…`。排序规则（唯一解释，优先键是分组不是全局时间）：**先按项目分组，组间按该组在本档内最近一条的时间倒序，组内按时间倒序**（分组和排序都在单个档内做，不能拿其他档的新旧来给本档排位，否则「待处理」菜单会因为某个项目刚完成了一条更晚的对话而看起来乱序），时间相同则以 `项目名`、`对话名` 字典序兜底。选这一条而不是「全局时间倒序 + 碰巧同项目才分隔」，是因为同一个项目的几个对话聚在一起才扫得动；代价是全局最新的一条可能不在第一行。
- 菜单为空时显示一行不可点的「没有已完成的对话」。注意这是**防御性分支**：计数为 0 时 chip 本身不可点，菜单根本不会被打开，只有「渲染后到点击前恰好被清空」才会走到。空态的说明由 chip 自己的 tooltip 承担（见下一条）。
- 键盘可达：chip 可 Tab 聚焦，Enter 展开，Esc 关闭（复用现有菜单的单开与点击外部关闭逻辑）。
- 会话被关掉 / 项目被移除时，对应行立即消失（订阅 `session-removed` / `project-removed`）。

## 4. 三档映射，与「已完成」的语义

渲染层现有状态机 `working | waiting | input | completed | idle`（`src/renderer/session-activity.ts`）。

| chip | 包含的状态 |
|---|---|
| 进行中 | `working` |
| 待处理 | `input`（等权限/等回答），或 `waiting` **且本会话至少工作过一次** 且 **不是被用户打断的** |
| 已完成 | `completed` **且该会话自完成以来未被查看过** |
| （不显示） | `idle`（PTY 退出 / 未启动），以及任何「从未上报过状态」的会话 |

**待处理为什么不等于 `waiting`。** 三个陷阱，全部来自 `session-activity.ts` 的现有实现：

1. `initSession()` 把每个新 spawn 的会话**初始置为 `waiting`**。直接拿 `waiting` 当待处理，一开新 tab 就凭空多一条「待处理」。
2. `SessionStart` 这个真实 hook 也映射成 `waiting`（`claude-cli.ts` 的 `ideEvents` 表）。所以光加一个「收到过 hook」标志还不够 —— 空的新会话照样会进来。
3. `notifyInterrupt()` 在你按下 Esc 时把状态设为 `waiting`。你刚亲手打断的东西不该反过来提醒你。

因此判定要求 `session-activity.ts` 暴露两个**只读**访问器（不改变任何现有行为）：

- `hasWorked(sessionId)` —— 本会话历史上是否进过 `working`。新开的空会话没工作过 → 不进待处理；工作过然后卡在等权限 / StopFailure / 等你回答 → 进。
- `isInterrupted(sessionId)` —— 复用已有的私有 `interrupted` 标志（`notifyInterrupt` 置、下一个非 working hook 清、`UserPromptSubmit` 清）。为真则排除。

还有一条诚实性规则：**从未上报过状态的会话不进任何一档**。已存在的 pi/opencode 会话在升级后、扩展安装前拿不到任何事件（见 §9 风险 4），此时它们应该不出现，而不是以 `waiting` 身份冒充「待处理」。这就是反目标「chip 不说谎」的具体执行方式。

**「已完成」会减少，这是本设计的核心判断。** 现有 `completed` 是粘性的（直到新 prompt 或 PTY 退出才变），如果直接拿它做分档，一颗已完成的会话会永远留在列表里，几小时后这个列表又变成一堆看不懂的旧条目 —— 和现在的问题一样，只是换成绿的。所以第三档定义为「完成了我还没看」：

- 判定直接复用 `src/renderer/session-unread.ts`：它已经在 `working → waiting|completed|input` 且**该会话不是当前活跃会话**时记 unread，并在你切到它时清掉。所以 `已完成 = status === 'completed' && isUnread(id)`。
- 你正在看着它跑完 → 当场就不是 unread → 不进「已完成」（你看到了，不需要提醒）。
- 待处理不吃 unread：一个等在权限弹窗上的会话，无论你看没看过都是待处理，这是行动项而不是提醒。
- unread 集在内存里，重启后清空；状态机本来也是内存态重启归 idle，所以重启后三档都是 0 —— 不伪造历史。

## 5. 架构与数据流

### 5.1 现有管线（不改）

```
CLI hook / 扩展 ──写文件──> <os.tmpdir()>/rcode/<sessionId>.status   内容: "Event:status"
                                        │
                        src/main/hook-status.ts（fs.watch + 轮询）
                                        │ ipc: session:hookStatus(sessionId, status, hookName)
                        preload onChannel → src/renderer/index.ts:189
                                        │
                        session-activity.ts: setHookStatus(...)
                                        │ onChange
              tab 状态点 / project-status / session-unread /（新）status-chips
```

- `STATUS_DIR = path.join(os.tmpdir(), 'rcode')`，文件内容格式 `Event:status`（`hook-commands.ts` 的 `${event}:${status}`）。
- 会话 id 通过环境变量 `RCODE_SESSION_ID` 传给 hook 子进程（codex / copilot / gemini 已如此）。claude 走 `CLAUDE_IDE_SESSION_ID`，不动它。
- **新增的 pi / opencode 一律写同一个目录同一个格式**，所以 `hook-status.ts`、IPC、preload、`session-activity.ts` 一行都不用改。这是选文件协议而不是 HTTP 的全部理由。

### 5.2 新：pi 扩展

写入 `~/.pi/agent/extensions/rcode-status.ts`（pi 的全局自动发现目录，见 pi `docs/extensions.md`：`~/.pi/agent/extensions/*.ts`）。RCode 已经往 `~/.pi/agent/keybindings.json` 写过东西（`pi-keybindings.ts`），有先例。

事件 → 状态映射（**已核对 pi 扩展文档，两处是坑**）：

| pi 事件 | 写入状态 | 说明 |
|---|---|---|
| `session_start` | `SessionStart:waiting` | reason 为 startup/new/resume/fork 都一样 |
| `before_agent_start`、`agent_start`、`tool_call`、`ui_prompt_end` | `PreToolUse:working` | |
| `ui_prompt_start` | `PermissionRequest:input` | **坑 1**：pi 用这个事件通知「在等用户选/确认/输入」，正是待处理 |
| `agent_settled` | `Stop:completed` | **坑 2**：**不能用 `agent_end` 当完成** —— 文档明确 `agent_end` 不是最终 idle（之后还可能自动重试、自动压缩、接队列消息），`agent_settled` 才是「pi 不会再自己继续跑」 |
| `agent_end` | `Stop:completed`（延时 1.5s） | 仅作旧版 pi 的降级路径：起定时器，期间任何 `agent_start`/`tool_call` 取消；`agent_settled` 一到即取消并立即写完成 |
| `session_shutdown` | `SessionEnd:completed` | |

实现约束：

- 单文件、无依赖、**全程 try/catch，绝不抛**（扩展在 pi 进程内运行，抛异常会打扰用户会话）。
- 读 `process.env.RCODE_SESSION_ID` 与 `process.env.RCODE_STATUS_DIR`；任一缺失即静默退出（用户自己裸跑 pi 时不该有任何副作用）。
- 文件头带 `// @rcode-managed` marker；只覆盖/删除自己这个文件，**不碰 extensions 目录里的其他任何东西**。
- `agent_settled` 在旧版 pi 上可能不存在（注册未知事件是否报错需实测）——注册失败或未知事件一律忽略，并用「`agent_end` + 1.5s 防抖 + 新活动取消」降级，不允许在自动重试中间闪出「已完成」。

### 5.3 新：opencode 插件

写入 `<opencodeConfigDir>/plugins/rcode-status.js`（orca 同一位置：`join(configDir, 'plugins')`）。**已对真实安装核实**：opencode v2.4.2 的日志显示全局插件确实从 `~/.config/opencode/plugins/` 加载（`msg="loading plugin" ... rcode-status.js`）。configDir 解析顺序：`OPENCODE_CONFIG_DIR` 环境变量 → `XDG_CONFIG_HOME/opencode` → `~/.config/opencode`。

**导出形状是硬约束，实测踩过两次坑**（两次都是「测试全绿、功能静默不生效」）：

1. 文件必须是 **ESM**，`module.exports` 在 import 时直接抛错，插件静默不加载。
2. `default` 导出必须是 **v2 的插件定义对象** `{ id, server, setup }`。只给一个函数当 default、或干脆没有 default，opencode 会整份拒绝：`Plugin must export a default definition with an id and an effect or setup function`。
3. v1 调导出工厂拿 `{ event }`；v2 的 `setup(ctx)` 给 `ctx.event.subscribe({signal})` 流。同一份文件两种都支持，事件名两套都认。

订阅 opencode 事件总线（v1 与 v2 的词汇都映射，因为同一份文件可能被任一版本加载）：

| 事件 | 写入状态 |
|---|---|
| `permission.asked`、`question.asked`、`form.created` | `PermissionRequest:input` |
| `permission.replied`、`question.replied`、`question.rejected` | `PreToolUse:working` |
| `message.part.updated`、`session.status`、`session.execution.started`、`session.next.*` | `PreToolUse:working` |
| `session.idle`、`session.execution.succeeded` | `Stop:completed` |
| `session.error`、`session.execution.failed`、`session.execution.interrupted` | `StopFailure:waiting` |

同样：marker 注释、幂等、try/catch 吞掉一切、缺环境变量时静默不做事。

### 5.4 provider 改动（`src/main/providers/`）

- `pi-provider.ts` / `opencode-provider.ts`：`capabilities.hookStatus` 由 `false` 改 `true`；实现真正的 `installHooks(projectPath, configDir)`（写扩展/插件，幂等）与 `validateSettings()`（返回 `hooks: 'complete' | 'missing'`，判断「我们的文件存在且内容与当前源码一致」）。
- 两个 `buildEnv` 加 `RCODE_SESSION_ID = sessionId` 与 `RCODE_STATUS_DIR = STATUS_DIR`（`opencode` 若已有环境注入逻辑，合并进去）。
- 安装时机：**跟随现有四种 provider 的启动期安装**（`main.ts` 的 `runDeferredStartupWork` → provider 循环），不要挂在 spawn 路径上 —— 扩展/插件是全局的，每个会话都写一次纯属浪费；且已有 pi 会话在安装后需要重启才生效（见 §9 风险 4）。
- **profile 不在本次范围内，只装全局。** 核实过了：`CliProvider.installHooks` 的第二个参数是 `projectPath` 而**不是** configDir（`providers/provider.ts`），启动期循环也不枚举 profile（`main.ts` 的 `runDeferredStartupWork`）；更关键的是 pi / opencode 的 `buildEnv` 根本**不读** `opts.configDir`，也没有任何机制把这两个 CLI 的配置目录重定向到 profile 目录 —— 所以今天 pi/opencode 的会话压根不会被绑到 profile 上（`resolveProfile` 是 provider 匹配的，claude 的 profile 不会落到 pi 会话）。给一个永远不会被读到的位置写扩展等于写了个死功能。因此：不改 `installHooks` 签名、不枚举 profile、`validateSettings(projectPath, configDir)` 在 pi/opencode 上永远拿到 `undefined` configDir。将来这两个 provider 支持 profile 时，装到哪里跟着那件事一起做。
- 注意 `capabilities.hookStatus = true` 会联动两处 UI：`components/setup-checks.ts` 与 `components/preferences/setup-section.ts` 会开始对 pi/opencode 报「hooks 未装」，所以 `installHooks` 与 `validateSettings` 必须同时land，否则用户会看到假的警告。

### 5.5 渲染层

新增 `src/renderer/components/status-chips.ts`：

- **纯函数 selector**（无 DOM，可单测）：`selectStatusBuckets(input)`，`input = { projects, statusOf, changedAtOf, isUnread, hasWorked, isInterrupted }` → `{ working: Row[], pending: Row[], completed: Row[] }`，`Row = { sessionId, sessionName, projectId, projectName, providerId }`。所有输入都是注入的函数，selector 自己不读模块单例，这样测试不需要 `_resetForTesting()`。排序按 §3 的「先分组、组间按最新时间、组内按时间」规则；`changedAtOf` 由 chip 模块自己在 `onActivityChange` 里记（不改 `session-activity.ts` 的存储），`hasWorked` / `isInterrupted` 是 §4 要求的两个只读访问器。
- `session-unread.ts` 需要一处修补：目前它只在 `session-changed` 时清 unread（`state.ts` 的 `setActiveProject` 只发 `project-changed`）。不修的话，从左侧项目行切过去时，屏幕上正看着的那个已完成的对话仍挂在「已完成」里并保留未读点。改成 `session-changed` 或 `project-changed` 都走同一段「清除当前活跃会话的 unread」，顺手把现有未读点的一个旧毛病一起修了。
- `initStatusChips()` 在 `index.ts` 的初始化表里注册；订阅 `session-activity.onChange`、`session-unread.onChange`、`appState` 的 `project-added/removed`、`session-added/removed`、`session-changed`。
- 挂在 `renderTitleBar()`（`components/title-bar.ts`）里 `+#新建项目` 之后、`spacer` 之前 —— 位置由现有 DOM 顺序自然给出，Windows 的 titleBarOverlay 系统按钮在最右，chip 在 spacer 左侧不会撞上。
- 菜单复用 `showContextMenu(entries)`（`src/renderer/context-menu.ts`，已支持 `MenuSeparator`），每条 `MenuOption.onClick` 调 `appState.setActiveProject(projectId)` + `setActiveSession(projectId, sessionId)`。
- 新图标加到 `src/renderer/icons.ts`（沿用 `STROKE_ICON` 风格）：进行中=旋转/脉冲圆，待处理=问号圆或半圆，已完成=对勾圆。样式放 `styles/title-bar.css`，只准用 token。

## 6. 方案选择（三个入口 × 三个位置）

**状态怎么送回主进程**

| 方案 | 取舍 | 结论 |
|---|---|---|
| A. 复用 `.status` 文件协议 | 零新 IPC/鉴权/重试；与已有四家同一条管线；缺点是要靠 settle 后写文件 | **采用** |
| B. 本地 HTTP 上报（orca 路线） | 抗进程竞态更强；但 orca 为此写了 ~1900 行 pi 扩展 + 十几个 plugin 模块，那是为远程/WSL/手机端服务的，vibeyard 没有这些场景 | 否决 |
| C. 嗅探终端输出 | 零侵入，但 pi 用 `--tui-mode regular` 持续重绘，静默判定不可用，也分不出「等权限」和「在思考」 | 否决 |

**chip 放哪**

| 方案 | 取舍 | 结论 |
|---|---|---|
| 标题栏（全局） | 与会话的全局语义一致；`+新建项目` 就在旁边，位置符合直觉 | **采用** |
| tab bar `#tab-actions` | 那里是按项目的，跨项目汇总驻留会自相矛盾 | 否决 |
| 左侧 Active Sessions 面板加计数头 | 最省事，但该面板单项目时整体隐藏，且没有「已完成」概念 | 否决 |

## 7. 偏好项与 i18n

- `Preferences.statusChips?: boolean`（缺省 ⇒ **开**，与 `closeToTray` 同风格），暴露在 **Preferences → General** 一行 `标题栏显示会话状态`；关掉即整组 chip 不渲染。理由：三颗常驻 chip 会占标题栏宽度，给不想看的人一个出口比争论默认值便宜。
- 文案全部走 `t()`，`en` + `zh-CN` 两份：`titleBar.statusWorking` / `statusPending` / `statusCompleted` / `statusEmptyWorking` / `statusEmptyPending` / `statusEmptyCompleted` / `statusMore` / `general.statusChips`。

## 8. 测试

- `components/status-chips.test.ts`：selector 纯函数 —— 三档的九宫格（状态 × unread）；**空会话不进待处理**（没 `hasWorked`）；**被 Esc 打断的不进待处理**；从未上报的会话三档皆无；分组与排序（含同时间兜底）；会话已关闭时不出现在结果里。
- `session-activity.test.ts`：新增 `hasWorked` / `isInterrupted` 的转移用例（初始 false、working 后 true、`UserPromptSubmit` 清打断）。
- `session-unread.test.ts`：`project-changed` 也清当前活跃会话的 unread。
- `providers/pi-status-extension.test.ts`：生成源码包含全部六个事件与 marker；文件路径正确；重复安装幂等（第二次不再写、内容不变）；写失败不抛。
- `providers/opencode-status-plugin.test.ts`：同上 + configDir 解析优先级（`OPENCODE_CONFIG_DIR` 优先）。
- `hook-status.test.ts`：补一条「pi/opencode 会话 id 的 `.status` 文件被消费」用例。
- 跨平台注意：断言写文件路径一律用 `path.join` 构造，不写字面量 `/`（Windows CI 会挂）。
- 手工验收：六个 provider 各起一个会话，跑一个短任务，确认三档计数与颜色正确；pi 触发一次权限确认 → 进「待处理」；点「已完成」里的一行 → 切过去且该行消失。

## 9. 留给实现者 / 已知风险

1. **pi 扩展在进程内**：任何异常都会打扰用户会话 → 全 try/catch，禁止网络、禁止读用户数据、禁止改 pi 的状态。
2. **写共享全局目录**：`~/.pi/agent/extensions/` 与 `<opencode>/plugins/` 都不是我们独占的。只写/只删带自己 marker 的文件，永不清理别人的。
3. **opencode 的插件契约已对真实安装（v2.4.2）验证完毕** —— 目录、ESM 形状、`default = { id, server, setup }`、两套事件名均已定案并在真机跑通（`PreToolUse:working` → `Stop:completed`）。剩下的未知只有一个：别的 major 版本可能再改契约，那时会在启动日志里如实报 `failed to load plugin`，不会静默。
4. **已开着的会话需要重启才上报**：扩展/插件在 CLI 启动时加载。安装发生在 app 启动，升级后第一波 pi/opencode 会话要重开才进 chip。可接受，但释放说明里要写。
5. **`agent_settled` 的版本可用性**未验证（旧版 pi 可能没有）→ 见 §5.2：`agent_settled` 立即上报，`agent_end` 走 1.5s 防抖且被新活动取消。
6. **外部 UI 能力已核实**：`showContextMenu` 的 `MenuOption` 已经支持 `disabled` 与分隔线（`src/renderer/context-menu.ts`），原风险「需要给菜单加 disabled」不存在。
7. **`hasWorked` 让“待处理”在进程重启后为真但计数不完整**：重启后状态机归 idle，已有会话需要再次工作一次才会重新进待处理。这是内存态的正常后果，不伪造。
8. 50 行上限与分组分隔线是新行为，需确认在 200+ 会话时不卡（菜单是一次性 DOM，不虚拟化；50 行够短）。

## 10. 分期建议

- **P1（本次）**：pi + opencode 状态上报 → 标题栏三颗 chip + 菜单 → 偏好开关 → 单测。
- 后续（不在本次）：chip 上的「全部标为已读」；只看某项目时的代号过滤；pi/opencode 的 Inspector 时间线（`.events`）。

## 11. 独立评审后的决定（2026-12-07）

一个独立 reviewer 拿这份文档当「只能看文档、不能问作者」的施工方读了一遍，提出 5 个会导致猜错的问题。全部由本设计当场定案，不需要产品侧再确认：

| # | 问题 | 决定 | 理由 |
|---|---|---|---|
| 1 | 待处理会因 `initSession` 初始 `waiting` / `SessionStart` / `notifyInterrupt` 而说谎 | 加 `hasWorked` + `isInterrupted` 两个只读访问器，未上报过的会话三档皆无 | 见 §4；牺牲一点 API「零改动」的美感，换 chip 不说谎 |
| 2 | profile 是否在范围内 | 不在。只装全局，不改 `installHooks` 签名 | 核实过：pi/opencode 的 `buildEnv` 不读 `configDir`，写进 profile 目录没人读，是死功能 |
| 3 | Esc 打断的会话是否进待处理 | 不进 | 你刚亲手停下的东西反过来提醒你，是噪声 |
| 4 | 左侧项目行切过去时，已完成行会不会残留 | 修 `session-unread.ts`，`project-changed` 也清 unread | `setActiveProject` 不发 `session-changed`；不修就会「正看着它，它还在列表里」 |
| 5 | 「按项目分组」与「全局时间倒序」互斥 | 分组优先：组间按组内最新一条倒序，组内按时间倒序，字典序兜底 | 同一项目的对话聚在一起才扫得动 |

其中 #1 实际上是对原设计的修正（原文只写了「`waiting` 进待处理」），#4 顺带修掉一个现有的未读点旧毛病。
