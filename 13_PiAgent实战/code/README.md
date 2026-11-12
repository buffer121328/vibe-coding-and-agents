# 第十三章代码：Pi Agent（基线 v1.5.0）

> 📌 **一句话说明**：这份代码是本章的生产环境用法示例集——`s01`～`s11` 是实战小节的最小实现，`s18`～`s21` 是不需要 API Key 的原理实验，全部按 Pi 1.5.0 的接口写好，可以直接搬进自己的项目改。

这些示例对应 [第十三章](../README.md) 的 13.1～13.11 和 13.18～13.21，命名沿用全仓惯例：**`sNN` = 第 13.N 小节**。随书代码直接依赖固定到 `1.5.0`，示例用到的 API 已逐一对照 1.5.0 官方类型定义核验。13.13～13.17 的[原理篇](../13_底层架构与源码地图.md)对照同版本官方源码；新增的 s18～s21 用模型替身驱动官方运行时，不需要 API Key。当前 Pi 最新版为 1.5.0，更新内容和迁移提示见[章节导读](../README.md)的版本更新段落。

## 准备

```bash
cd 13_PiAgent实战/code
npm install --ignore-scripts
```

Node.js 要求 **22.19 或更高版本**。13.1～13.11 中涉及真实模型的示例，需要先完成 `/login` 或设置 Provider 的 API Key；下面的原理实验可直接运行。

## 无需 API Key 的原理实验

```bash
npm run lab:trace       # 请求、工具结果、事件与会话条目
npm run lab:context     # 临时上下文文件与技能目录
npm run lab:failure     # 重试次数、错误分类与工具异常
npm run test:principles # 16 项确定性测试
```

首次安装依赖需要网络；这些实验运行时不调用真实模型、不加载 `.env`，工具只操作内存或临时教学文件。它们验证 Pi 的程序规则，真实模型决策与 Provider 网络行为要另外验收。讲解与练习见 [13.18](../18_完整任务的逐步剖析.md)～[13.21](../21_原理实验与测试方法.md)。

## 配置真实模型（`.env`）

示例代码支持把**真实模型配置**放在 `.env` 里，自己填、不外传。模板已经按 **MiniMax M Plan**（原来的 Coding Plan）预置好：

```bash
cp .env.example .env
# 编辑 .env：填 MINIMAX_CN_API_KEY，再确认 PI_DEMO_MODEL=provider/模型ID
```

| 变量 | 作用 |
| :--- | :--- |
| `MINIMAX_CN_API_KEY` | M Plan 密钥（`sk-cp-` 开头），走 Pi 内置的 `minimax-cn` provider，端点 `https://api.minimaxi.com/anthropic` |
| `MINIMAX_API_KEY` | 国际端点备用（`https://api.minimax.io/anthropic`），默认注释掉；国内网络不通时才启用 |
| `PI_DEMO_MODEL` | 用哪个模型，格式 `provider/模型ID`，默认 `minimax-cn/MiniMax-M3.1-Flash`；留空用默认 |
| `PI_DEMO_MODEL_ALT` | 只有 `s05` 对比实验用的第二个模型，默认 `minimax-cn/MiniMax-M3` |
| `PI_DEMO_THINKING` | 思考等级，留空由 Pi 按模型能力决定；`MiniMax-M3.1-Flash` 支持 `low`/`medium`/`high`/`xhigh`/`max` |
| `ANTHROPIC_API_KEY` 等 | 换其他 Provider 时才用，Pi 原生读取这些环境变量（填哪个走哪个 Provider） |

M Plan 的密钥和按量付费的 API Key **不互通**，额度也只走 M Plan 套餐；换 Provider 记得同步改 `PI_DEMO_MODEL` 的 provider 前缀。

规则就三条：

1. **`.env` 是密码文件**：`.gitignore` 已挡住它，永远别提交、别截图、别贴进对话；
2. 原有真实模型 `.mjs` 示例通过 [`env.mjs`](env.mjs) 自动读 `.env`；s18～s21 的原理实验不使用它；
3. **扩展类示例**（`s03`/`s04`/`s06`/`s10`）是被 `pi` 加载的，配置要先进 shell：
   `set -a; source .env; set +a`，然后再跑 `pi --extension ...`。

真实模型示例没配 `.env` 时，会使用 Pi 可用的登录凭据与模型配置；仍需先完成认证。原理实验独立使用固定回复。

## 示例对照表

| 文件 | 章节 | 干什么 / 怎么跑 |
| :--- | :--- | :--- |
| **`s01_first_session.mjs`** | 13.1 安装与首次会话 | 环境自检（Node、pi、凭据线索）+ 第一条只读任务。`node s01_first_session.mjs`（`--dry-run` 只看命令） |
| **`s02_event_loop.mjs`** | 13.2 核心概念与智能体循环 | 把"提示 → 模型 → 工具 → 结果"事件流打印成时间线。`node s02_event_loop.mjs` |
| **`s03_tool_and_gate.ts`** | 13.3 工具与安全边界 | 自定义工具"五个合同"（word_count / replace_text）+ 危险命令门禁。`pi --no-extensions --extension ./s03_tool_and_gate.ts` |
| **`s04_compaction_hook.ts`** | 13.4 会话与上下文压缩 | `session_before_compact` 接管手动压缩，输出结构化摘要。`pi --no-extensions --extension ./s04_compaction_hook.ts` |
| **`s05_provider_compare.mjs`** | 13.5 Provider、模型与迁移 | 同一任务双 Provider 对比，输出打分清单。`node s05_provider_compare.mjs anthropic/X openai/Y` |
| **`s06_hello_extension.ts`** | 13.6 扩展与自定义工具 | 最小扩展：`/hello` 命令 + `current_time` 工具 + 四个生命周期钩子。`pi --no-extensions --extension ./s06_hello_extension.ts` |
| **`s07_scout_delegator.mjs`** + **`s07_agents/`** | 13.7 子 agent 与任务委派 | spawn 版最小委派器 + scout/planner/reviewer/worker 四个角色定义。`node s07_scout_delegator.mjs` |
| **`s08_sdk_minimal.mjs`** | 13.8（SDK 部分） | `createAgentSession` 进程内嵌入 + 事件订阅流式输出。`node s08_sdk_minimal.mjs` |
| **`s08_sdk_custom_tool.mjs`** | 13.8（SDK 工具） | `defineTool` + `customTools` + `noTools:"builtin"`。`node s08_sdk_custom_tool.mjs` |
| **`s08_rpc_client.mjs`** | 13.8（RPC 部分） | 严格 LF 分帧的 RPC 客户端，等到 `agent_settled` 才收工。`node s08_rpc_client.mjs "你的任务"` |
| **`s09_pi_package/`** | 13.9 包、主题、技能与发布 | 最小 Pi 包：扩展 + 技能 + 提示模板 + 完整 dusk 主题。`pi install ./s09_pi_package` |
| **`s10_repo_inspector.ts`** | 13.10 综合实战 | 仓库巡检助手：`repo_stats` 工具 + `/repo-check` 命令 + 门禁。`pi --no-extensions --extension ./s10_repo_inspector.ts` |
| **`s11_smoke_test.sh`** | 13.11 版本差异与排障 | 升级后冒烟回归（含 `jq -s` 正确姿势）。`bash s11_smoke_test.sh` |
| **`s18_task_trace.mjs`** | 13.18 完整任务的逐步剖析 | 三次模型请求、工具配对与内存会话条目。`npm run lab:trace` |
| **`s19_context_lab.mjs`** | 13.19 上下文工程与提示组装 | 上下文文件优先级、技能目录与全文的区别。`npm run lab:context` |
| **`s20_failure_lab.mjs`** | 13.20 失败恢复与运行控制 | 官方重试函数与核心工具异常合同。`npm run lab:failure` |
| **`s21_principles.test.mjs`** | 13.21 原理实验与测试方法 | 16 项确定性测试，覆盖调度、错误、取消、分支、压缩投影等。`npm run test:principles` |
| **`project/`** | 13.2 / 13.10 | 项目级配置示例：`AGENTS.md` + `.pi/settings.json`（只读工具 + 压缩参数） |

13.12 的配套"代码"是 [../projects/](../projects/README.md) 里的两个真实项目快照（pi-review、mini-agent），这里不重复。

### 建议的练习顺序

这份代码分成两类，建议分开练，不要混着跑。

**先跑原理实验**（`npm run lab:*` 和 `npm run test:principles`）。它们不需要 API Key、不联网、每次运行结果确定，所以适合用来建立对机制的准确理解。推荐顺序是 `lab:trace` → `lab:context` → `lab:failure` → `test:principles`：先看一次完整任务的消息与事件怎么流动，再看上下文是怎么组装和裁剪的，然后看失败时分别怎么处理，最后用 16 项断言把前面几节的规则固化下来。

**再跑真实模型示例**（`s01`～`s11`）。这一步需要配置 `.env` 或完成 `/login`。真实模型每次输出都不完全一样，所以它验的不是"输出对不对"，而是"流程通不通、扩展有没有被加载、门禁有没有拦住"。当你需要确认某个扩展行为时，跑真实模型才有意义。

顺序反过来的问题是：真实模型输出有随机性，出问题时很难区分是扩展写错了还是模型这次没按预期行动。原理实验没有这个干扰因素，先用它把机制的预期行为固定下来，再上真实模型，事半功倍。

## 目录里的其他文件

| 文件 | 作用 |
| :--- | :--- |
| `.env.example` | 真实模型配置模板（复制成 `.env` 后自己填） |
| `.gitignore` | 挡住 `.env` 和 `node_modules/`，密钥不进版本库 |
| `env.mjs` | 原有真实模型示例共用的零依赖 `.env` 加载器 |
| `theory-lab/fake-model.mjs` | s18～s21 共用的模型回复夹具、工具与事件观察助手 |

## 项目级配置示例

```bash
cd project
pi --extension ../s10_repo_inspector.ts
```

首次加载项目资源时按提示选择信任；临时脚本可使用 `--approve` 或 `--no-approve` 明确指定。

## 安全提醒

- 扩展与 SDK 工具以宿主进程权限运行，没有内建沙箱；
- `--no-extensions` 只关闭自动发现，不会阻止显式 `--extension`；
- `content` 会进模型上下文，`details` 供扩展和渲染器使用；
- 大输出要截断或落盘；
- 无人值守任务请使用容器或虚拟机隔离；
- 共享 JSONL、HTML 或 gist 前检查密钥和源码。

前两条最容易被误解。`--no-extensions` 的作用是"别自动去发现目录里的扩展"，而不是"禁止加载扩展"——它和 `--extension` 一起用时，后者依然生效，因为显式指定的就是你确认要加载的那个。这个设计是为了让你在测试某个扩展时排除其他扩展的干扰，而不是一道安全开关。

第三条决定了扩展里信息往哪儿放。`content` 是要送给模型的，意味着它会占用上下文预算，也意味着它会被写进会话记录；`details` 是给扩展自己或界面用的，不进上下文。把大段结果塞进 `content` 会同时造成两个问题：上下文迅速膨胀，而且敏感信息被持久化到会话文件里。正确做法是把结果截断后放进 `content`，完整内容写到文件，只在 `content` 里留路径。

最后一条的实际判断标准是：这份代码会不会在你不盯着的时候自己跑起来。如果会（比如放进 CI、定时任务或者一个长期运行的 Agent 进程），就应该放进容器或虚拟机里，把隔离交给操作系统去做——Pi 自身不提供这个能力，扩展里写的 `bash` 命令能访问什么，完全取决于 Pi 进程本身的权限。
