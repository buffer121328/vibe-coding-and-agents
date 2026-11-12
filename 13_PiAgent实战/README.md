# 第十三章：Pi Agent 实战与原理 —— 从终端使用到底层运行机制

> Pi 由几层组成：模型决定下一步做什么，循环负责调度工具，会话文件保存历史记录，终端界面负责展示进度。本章先带你使用和扩展，再沿官方源码拆开运行机制，解释“为什么这样设计、每一层怎样配合、出了问题去哪儿找”。

> 📌 **一句话说明**：这一章讲的是 Pi 怎么在生产环境里用——配模型与版本、写扩展、做 SDK/RPC 集成、管工具权限与上下文、兜住失败与重试，每一节都有可运行的代码和源码出处。

## 本章定位与资料基线

本章是仓库的**第十三章**，面向已经读过第八章手搓 Agent、或想使用和理解 Pi 的读者。随书代码把 Pi 直接依赖固定为 `1.5.0`，示例用到的 API 已逐一对照 1.5.0 的官方类型定义核验。13.13～13.21 的原理与实验篇也对照 **v1.5.0 官方源码**；13.18～13.21 还用模型替身驱动官方运行时，验证关键机制：

- **Pi 官方仓库**：[earendil-works/pi](https://github.com/earendil-works/pi)
- **原理篇源码基线**：[Pi v1.5.0](https://github.com/earendil-works/pi/tree/v1.5.0)
- **版本变更记录**：[Pi coding-agent CHANGELOG](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/CHANGELOG.md)
- **官方文档**：[pi.dev 文档](https://pi.dev/docs/latest/)
- **中文教程索引**：[Piagent 中文教程](https://piagent.fyi/zh/guides/)（社区站点，非官方；教程页面最近一次更新时间为 2026-08-31）
- **本章随书代码**：[code/](code/)
- **实战项目源码与导读**：[projects/](projects/README.md)

> **版本说明**：官方 `pi.dev/docs/latest` 持续更新，随书代码与原理篇固定到 1.5.0。2026-11-07 核对时，Pi 最新 npm 版本为 `1.5.0`；遇到差异时，先运行 `pi --version`，再查对应版本源码、[官方文档](https://pi.dev/docs/latest/) 与 [变更记录](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/CHANGELOG.md)。

### 2026-11-07 更新：Pi 1.5.0 的关键变化

Pi 1.5.0 在 2026-11-02 发布。本章代码和说明已同步到这个版本，下面几项会直接影响扩展、MCP 和宿主集成：

- 工具参数校验改用 `pi-schema`。超出 JSON Schema 的 TypeBox 特性（例如 `Type.Refine()`、`Type.BigInt()` 和 codec）不再作为工具参数合同的一部分；MCP 工具也会使用同一套参数转换和错误信息。
- `pi.exec()` 增加 `maxBuffer` 和 `truncated` 结果字段，宿主可以区分“命令失败”和“输出被截断”。
- `pi update` 支持通过 `PI_SELF_UPDATE_COMMAND` 或全局 `selfUpdateCommand` 交给其他包管理器或包装脚本执行。
- MCP OAuth 默认会自动选择 Client ID Metadata Document 或动态注册流程；`pi mcp add --oauth-client-registration` 可以显式指定注册方式。
- 内置模型目录升级到 models.dev v2；默认 OpenAI 模型和可用模型集合也随版本变化。

运行原理与示例时使用 1.5.0。以后升级版本时，再把版本差异记录到变更表，并重新运行 [13.11 的冒烟脚本](11_版本差异与排障.md) 和 [13.21 的确定性测试](21_原理实验与测试方法.md)。

## 你会得到什么

学完本章，你能完成六件事：

1. 安装 Pi、登录模型、在一个真实代码仓库里完成第一次会话；
2. 解释“提示 → 模型 → 工具 → 结果 → 下一轮”如何形成智能体循环；
3. 写一个带自定义工具、斜杠命令、事件钩子和安全闸门的 TypeScript 扩展；
4. 用 JSON、RPC 或 TypeScript SDK 把 Pi 嵌入脚本、CI、桌面端或自己的 Web 服务；
5. 沿源码解释分层、工具调度、流式消息、会话重建、压缩和扩展生命周期，并据此排查故障。
6. 追踪完整任务的请求与证据，设计上下文和失败预算，并用无需 API Key 的实验验证程序规则。

这六件事的难度并不一样，值得先分个层。

前三件事属于"会用"：安装、跑通循环、写扩展。它们的共同点是都有明确的成功标志——命令跑起来了、工具被调用了、扩展被加载了。这类目标适合边读边做，读到哪一节就把对应示例跑一遍。

后三件事属于"会解释、会排查"。写代码能跑通是一回事，能说清"为什么会这样"是另一回事，需要看源码。13.13 之后的内容基本都是这个层次，它不要求你写出新功能，但要求你在遇到现象时能定位到具体那一层。

这个区分也解释了本章为什么要把原理篇单独拆出来：如果只跟着示例做，遇到问题时会发现无从下手——因为示例只覆盖了正常路径。出问题时你需要的是一张能反查的地图，而这张地图只能从源码里画出来。

Pi 的各部分职责可以这样对照着看：

| Pi 的组成部分 | 具体是什么 | 解决的问题 |
| :--- | :--- | :--- |
| 模型与智能体循环 | 模型加上驱动它的循环 | 决定下一步做什么 |
| 内置工具 | `read`、`write`、`edit`、`bash` | 读文件、写文件、改代码、跑命令 |
| 上下文文件 | `AGENTS.md`、技能、Prompt 模板 | 每次开工都遵守同一套规矩 |
| 会话记录 | JSONL 会话树 | 继续、分叉、回放过去的工作 |
| 对外接口 | TUI、print、JSON、RPC | 把结果交给人或另一个程序 |
| 扩展机制 | Extension、SDK 自定义工具 | 按项目需要添加能力 |
| 权限边界 | 项目信任、容器、扩展自己的拦截器 | 控制“谁能读写什么、跑什么命令” |

这张表对应本章后面所有内容的分工。你读某一节时，可以先回到这里确认它讲的是哪一层，这样不容易把不同层的职责混在一起。

需要留意的是，这几层之间不是简单的包含关系。模型只负责生成文字和调用请求，它碰不到你的文件；真正打开文件的是运行在宿主进程里的工具函数；工具执行结果回到会话里，再由会话重新组装成下一轮发给模型的上下文。13.13 会沿着源码把这条链路完整走一遍，在那之前，你可以先把这张表当作后续章节的索引。

## 路线图

| 小节 | 文档 | 回答的问题 | 示例或源码观察 |
| :--- | :--- | :--- | :--- |
| **13.1** | [安装与首次会话](01_安装与首次会话.md) | 怎样装好 Pi 并完成第一次会话 | `s01`：环境自检 + 第一条只读任务 |
| **13.2** | [核心概念与智能体循环](02_核心概念与智能体循环.md) | 模型、循环、工具和界面各管什么 | `s02`：事件流时间线 + `project/` 上下文文件 |
| **13.3** | [工具与安全边界](03_工具与安全边界.md) | 为什么 Pi 不替你逐次弹确认框 | `s03`：自定义工具五合同 + 危险命令门禁 |
| **13.4** | [会话与上下文压缩](04_会话与上下文压缩.md) | 会话如何分叉，历史太长如何压缩 | `s04`：自定义压缩钩子 + 压缩参数 |
| **13.5** | [Provider、模型与迁移](05_Provider模型与迁移.md) | 换模型时哪些部分要改、哪些不用改 | `s05`：双 Provider 对比实验 |
| **13.6** | [扩展与自定义工具](06_扩展与自定义工具.md) | 怎样给 Pi 增加自己的工具 | `s06`：最小扩展 + 生命周期钩子 |
| **13.7** | [子 agent 与任务委派](07_子Agent与任务委派.md) | 怎样把独立的调查任务并行分出去 | `s07`：简化委派器 + 四个角色定义 |
| **13.8** | [RPC、JSON 与 SDK](08_RPC_JSON与SDK集成.md) | 怎样让另一个程序接管 Pi 的会话 | `s08`：SDK 嵌入、自定义工具、RPC 客户端 |
| **13.9** | [包、主题、技能与发布](09_包主题技能与发布.md) | 怎样把扩展打包分发给别人 | `s09`：最小 Pi 包（含完整主题） |
| **13.10** | [综合实战：仓库巡检助手](10_综合实战_仓库巡检助手.md) | 怎样把前面的零件装成一个完整工具 | `s10`：`repo_stats` + `/repo-check` + 门禁 |
| **13.11** | [版本差异与排障](11_版本差异与排障.md) | 教程和最新版不完全同步怎么办 | `s11`：升级后冒烟回归脚本 |
| **13.12** | [实战项目导入与学习路径](12_实战项目导入与学习路径.md) | 怎样从“会用”走到“可交付” | `projects/`：pi-review、mini-agent 快照与导读 |
| **13.13** | [底层架构与源码地图](13_底层架构与源码地图.md) | 模型、循环、会话和界面如何分工 | `sdk.ts`、`Agent` 与 `AgentSession` 职责 |
| **13.14** | [Agent 循环与工具调度原理](14_Agent循环与工具调度原理.md) | 循环何时继续、何时结束，如何并行与取消 | `runLoop()`、工具校验、队列、并发与事件顺序 |
| **13.15** | [模型适配与流式消息原理](15_模型适配与流式消息原理.md) | 各家接口不同，流式响应怎样接住 | 消息合同、系统消息、Provider、流式事件与历史兼容 |
| **13.16** | [会话树与上下文压缩原理](16_会话树与上下文压缩原理.md) | 历史很长而上下文有限时如何取舍 | 活动分支、上下文投影、切点与摘要重建 |
| **13.17** | [扩展运行时与设计取舍](17_扩展运行时与设计取舍.md) | 扩展如何注册、接线、保存状态与卸载 | Loader、Runner、钩子顺序、重载与权限边界 |
| **13.18** | [完整任务的逐步剖析](18_完整任务的逐步剖析.md) | 一次任务为什么需要三次模型决策 | `s18`：请求、调用、结果、事件与会话条目对应 |
| **13.19** | [上下文工程与提示组装](19_上下文工程与提示组装.md) | 上下文有限时，哪些材料该带、哪些该按需取 | `s19`：上下文文件选择、技能目录与提示组装 |
| **13.20** | [失败恢复与运行控制](20_失败恢复与运行控制.md) | 请求失败、工具出错、任务取消分别怎么处理 | `s20`：重试分类、次数、工具错误、取消与预算 |
| **13.21** | [原理实验与测试方法](21_原理实验与测试方法.md) | 怎样先验证规则，再拿真实任务验收 | `s21`：16 项确定性测试、改条件练习与真实任务验收 |

## 阅读与实验路线

- **先跑起来，再拆原理**：按 13.1～13.12 学习；遇到循环、模型、会话、扩展问题，跳到对应的 13.14～13.17，再回到示例核对。
- **先理解，再做扩展**：13.1 → 13.2 → 13.13～13.17 → 13.18～13.21，随后回到 13.3～13.12 做工具与集成练习。
- **无需密钥的原理实验**：安装 `code/` 依赖后，按 13.18 → 13.19 → 13.20 → 13.21，先预测、运行观察、解释原因，再修改条件核对。只用固定回复与教学材料。

### 各节之间的依赖

21 节不是互相独立的，有几处存在前后依赖，顺序读反容易卡住：

- **13.5 依赖 13.2**：Provider 和模型配置那节会用到 13.2 讲过的四层结构，尤其是"模型"和"会话"各自的职责边界。
- **13.7 依赖 13.6**：子 agent 的委派靠扩展机制实现，先要清楚扩展的加载与生命周期，才能理解子 agent 在什么时机被创建。
- **13.9 依赖 13.6**：打包发布讲的是把扩展、技能和模板组织成一个可分发的包，前提是你已经写过扩展。
- **13.14～13.17 依赖 13.2**：这四节是原理篇，分别拆开循环、消息、会话和扩展四层，但都建立在 13.2 的整体图景之上。
- **13.18～13.21 依赖 13.13～13.17**：这四节是把原理落到具体任务上，原理篇没读的话，实验里的每个断言都会缺少出处。

反过来，13.1、13.3、13.4、13.8、13.10～13.12 各自独立，可以按需跳读。只想跑通一个扩展，直接看 13.6；只想把 Pi 嵌进自己的程序，看 13.8；只想交一个完整作品，看 13.10。

13.13～13.17 以职责、调用过程、设计取舍和理解题为主，只有少量结构示意与伪代码；13.18～13.21 补上完整任务、上下文工程、失败恢复与可运行验收。不需要 API Key 才能阅读或运行原理实验；首次下载代码依赖需要网络。它讲的是 Agent 程序的底层，模型训练与神经网络原理见[独立概念册](../02_概念扫盲/README.md)。

## 中文教程抓取映射

下面这张表把 Piagent 中文教程的 15 个页面映射到本章，不做逐页直译，而是按读者要完成的工程任务重新合并：

| 中文教程页面 | 本章吸收的位置 |
| :--- | :--- |
| [Pi 快速上手](https://piagent.fyi/zh/guides/getting-started/) | 13.1、13.2 |
| [Pi 的安装与更新](https://piagent.fyi/zh/guides/installation-and-updates/) | 13.1、13.11 |
| [核心概念](https://piagent.fyi/zh/guides/core-concepts/) | 13.2、13.3 |
| [斜杠命令](https://piagent.fyi/zh/guides/slash-commands/) | 13.2、13.4、13.5 |
| [从 Claude Code / Cursor 迁移到 Pi](https://piagent.fyi/zh/guides/switching-from-claude-code/) | 13.5 |
| [扩展入门 101](https://piagent.fyi/zh/guides/extensions-101/) | 13.6 |
| [会话与历史记录](https://piagent.fyi/zh/guides/sessions-and-history/) | 13.4 |
| [主题与配色](https://piagent.fyi/zh/guides/themes-and-color/) | 13.9 |
| [Provider 与模型配置](https://piagent.fyi/zh/guides/providers-and-models/) | 13.5 |
| [子 agent 与任务委派](https://piagent.fyi/zh/guides/subagents-and-delegation/) | 13.7 |
| [发布扩展](https://piagent.fyi/zh/guides/publishing-extensions/) | 13.9 |
| [自定义工具与 SDK 集成](https://piagent.fyi/zh/guides/custom-tools-and-sdk-integration/) | 13.3、13.6、13.8 |
| [上下文管理：压缩与分支摘要](https://piagent.fyi/zh/guides/context-and-compaction/) | 13.4 |
| [Pi 的 RPC 与 JSON 模式](https://piagent.fyi/zh/guides/rpc-and-json-mode/) | 13.8 |
| [向 pi 贡献代码](https://piagent.fyi/zh/guides/contributing-to-pi/) | 13.9、13.11 |

## Pi 的整机地图

```mermaid
flowchart LR
  U["用户提示"] --> I["TUI / print / JSON / RPC"]
  I --> S["AgentSession"]
  S --> C["上下文组装"]
  C --> M["Provider + Model"]
  M --> D["Assistant 决策"]
  D --> T["Tool 调用"]
  T --> O["工具结果"]
  O --> S
  S --> E["事件流"]
  E --> I
  X["Extension / Skill / Prompt / Theme"] --> C
  X --> T
  H["Session JSONL 树"] <--> S
  G["项目可信度 / 容器边界"] --> T
```

这张图最重要的地方是回环：**模型不是一次性回答，而是每次看完工具结果后再决定下一步**。TUI 只是其中一种"显示器"；同一个会话也可以被 `--mode json`、`--mode rpc` 或 SDK 消费。

图里还有两处关系值得先记住。第一处是 `O --> S`：工具执行完的结果会回到会话层，而不是直接拼给模型。会话层要先把结果整理成消息，再和历史一起组装成下一轮请求的上下文——这一层就是 13.15 和 13.19 要展开的内容。第二处是 `X --> C` 和 `X --> T` 两条线：扩展、技能、模板和主题可以在两个不同位置介入，一个影响送进模型的上下文，一个影响实际可用的工具集合。这个区别在 13.17 讲扩展运行时时会再次出现，也是排查"为什么我的扩展没生效"时最先要确认的事。

至于图上那条 `H["Session JSONL 树"] <--> S` 的双向箭头：会话不是只写不读的日志，每轮开始时都要从 JSONL 里取出当前分支的消息来组装上下文。所谓"保存全部历史"和"发送全部历史"不是一回事，中间的投影过程由上下文压缩机制负责。

## 快速开始

### 1. 安装

官方 npm 安装要求 Node.js **22.19 或更高版本**。普通安装不需要执行依赖的生命周期脚本：

```bash
node --version
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
pi --version
```

macOS / Linux 也可以使用官方安装脚本：

```bash
curl -fsSL https://pi.dev/install.sh | sh
```

Pi 也支持 pnpm、Yarn 和 Bun；卸载时使用安装它的同一个包管理器。Windows 走 npm 路径，额外的 PowerShell 工具要在设置里显式加入。

### 2. 登录模型

```bash
pi
```

在 TUI 里输入 `/login`，选择订阅或 API Key 提供商。也可以在启动前设置环境变量：

```bash
export MINIMAX_CN_API_KEY="sk-cp-..."
pi --provider minimax-cn --model MiniMax-M3.1-Flash
```

常见变量还包括 `MINIMAX_API_KEY`（MiniMax 国际端点）、`ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`GROQ_API_KEY`、`XAI_API_KEY` 和 `OPENROUTER_API_KEY`。凭据由 Pi 保存到 `~/.pi/agent/auth.json` 时，请把这个文件当作密码文件管理。随书代码还支持把这些配置放进 `code/.env`（模板见 [`code/.env.example`](code/.env.example)，已按 MiniMax M Plan 国内端点预置好），跑脚本时自动加载，省得每次 export。

### 3. 让它先做一个可核对的小任务

```text
请先读取 README.md 和 package.json，告诉我这个仓库怎样运行检查；不要修改文件。
```

默认工具是 `read`、`write`、`edit`、`bash`。只读工具 `grep`、`find`、`ls` 可以按需打开：

```bash
pi --tools read,grep,find,ls -p "只读检查这个仓库的目录结构"
```

### 4. 跑本章代码

```bash
cd 13_PiAgent实战/code
npm install --ignore-scripts

# 不需要密钥：先观察机制，再跑 16 项原理测试
npm run lab:trace
npm run lab:context
npm run lab:failure
npm run test:principles

# 可选：配置真实模型（自己填密钥，.env 不会被提交）
cp .env.example .env

# 先自检环境，再跑第一条只读任务
node s01_first_session.mjs

# 直接加载扩展，避免先复制到 ~/.pi/agent/extensions/
pi --extension ./s10_repo_inspector.ts

# 一次性运行 SDK 示例（需要已经配置好模型）
node ./s08_sdk_minimal.mjs

# 启动无头 RPC 客户端
node ./s08_rpc_client.mjs "解释这个仓库的入口文件"
```

`--extension` 的短写是 `-e`。项目级扩展来自不信任目录时会受项目信任设置影响；练习时可以显式使用 `--approve` 或 `--no-approve`，不要把“方便”误当成“安全”。

## 代码目录

示例代码按全仓惯例命名：**`sNN` 对应第 13.N 小节**；13.1～13.11 对应应用示例，13.12 使用项目快照，13.13～13.17 对照官方源码，13.18～13.21 使用固定模型回复的原理实验：

```text
13_PiAgent实战/code/
├── package.json                 # 锁定 Pi 版本与 TypeBox
├── .env.example                 # 真实模型配置模板（复制成 .env 自己填）
├── .gitignore                   # 挡住 .env，密钥不进版本库
├── env.mjs                      # 零依赖 .env 加载器，全章脚本共用
├── s01_first_session.mjs        # 13.1 环境自检 + 第一条只读任务
├── s02_event_loop.mjs           # 13.2 智能体循环事件时间线
├── s03_tool_and_gate.ts         # 13.3 自定义工具五个合同 + 危险命令门禁
├── s04_compaction_hook.ts       # 13.4 session_before_compact 自定义压缩
├── s05_provider_compare.mjs     # 13.5 双 Provider 最小对比实验
├── s06_hello_extension.ts       # 13.6 最小扩展 + 生命周期钩子
├── s07_scout_delegator.mjs      # 13.7 简化版子 agent 委派器
├── s07_agents/                  # 13.7 scout/planner/reviewer/worker 角色定义
├── s08_sdk_minimal.mjs          # 13.8 createAgentSession 最小嵌入
├── s08_sdk_custom_tool.mjs      # 13.8 defineTool 自定义工具
├── s08_rpc_client.mjs           # 13.8 严格 LF 分帧的 RPC 客户端
├── s09_pi_package/              # 13.9 最小 Pi 包（扩展+技能+模板+主题）
├── s10_repo_inspector.ts        # 13.10 仓库巡检助手（综合实战）
├── s11_smoke_test.sh            # 13.11 升级后冒烟回归
├── s18_task_trace.mjs           # 13.18 三次请求的完整轨迹，无需密钥
├── s19_context_lab.mjs          # 13.19 上下文文件与技能目录实验
├── s20_failure_lab.mjs          # 13.20 模型重试与工具失败实验
├── s21_principles.test.mjs      # 13.21 16 项原理测试
├── theory-lab/fake-model.mjs    # 固定模型回复，共用教学夹具
└── project/                     # 13.2 / 13.10 项目级配置示例
    ├── AGENTS.md                # 项目级上下文文件
    └── .pi/settings.json        # 项目级工具与压缩设置

13_PiAgent实战/projects/         # 13.12 的配套材料
├── pi-review/                   # Pi Extension：代码审查
└── mini-agent/               # Python 版极简 Pi 核心
```

完整的对照表在 [code/README.md](code/README.md)。代码里的 API 名称按 Pi 1.5 文档整理，并逐一对照 1.5.0 官方类型定义核验；如果你安装的是更新版本，先对照官方类型和变更记录，再运行示例。

## 一条最小的判断口诀

遇到 Pi 的新能力时，先问四个问题：

1. **它是提示还是执行？** 只改变说明文字时优先用 `AGENTS.md`、Skill 或 Prompt 模板；需要真正执行代码才写 Extension。
2. **它属于一次会话还是长期数据？** 跟着分支走的状态放工具结果 `details`；跨会话数据放外部存储；不要把所有状态都塞进文本上下文。
3. **它要给模型看还是给 UI 看？** `content` 会进模型上下文，`details` 主要给扩展和渲染器；大输出要截断并把完整结果写文件。
4. **它的系统边界在哪里？** Pi 默认继承当前用户权限；真正需要隔离时用容器、虚拟机或受控宿主，不要指望扩展自己变成沙箱。

## 官方与延伸阅读

- [官方 Quickstart](https://pi.dev/docs/latest/quickstart)
- [Pi 如何工作](https://pi.dev/docs/latest/how-pi-works)
- [扩展 API](https://pi.dev/docs/latest/extensions)
- [会话与历史](https://pi.dev/docs/latest/sessions)
- [上下文压缩](https://pi.dev/docs/latest/compaction)
- [JSON 事件流](https://pi.dev/docs/latest/json)
- [RPC 协议](https://pi.dev/docs/latest/rpc)
- [TypeScript SDK](https://pi.dev/docs/latest/sdk)
- [Pi Packages](https://pi.dev/docs/latest/packages)
- [安全边界](https://pi.dev/docs/latest/security)
- [配置与上下文文件](https://pi.dev/docs/latest/configuration)
- [MCP Servers](https://pi.dev/docs/latest/mcp)
- [Piagent 中文教程](https://piagent.fyi/zh/guides/)
