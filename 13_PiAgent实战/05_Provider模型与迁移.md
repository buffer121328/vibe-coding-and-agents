# 13.5 Provider、模型与迁移

> **本节示例**：[`code/s05_provider_compare.mjs`](code/s05_provider_compare.mjs) —— 同一任务双 Provider 对比实验。

> **继续拆到底层**：[13.15](15_模型适配与流式消息原理.md) 区分 Provider、API 与 Model，解释统一消息怎样变成服务请求，以及流式参数、停止原因和跨模型历史兼容。

## Provider 和模型不是一回事

- **Provider** 是访问模型的服务或账号，例如 Anthropic、OpenAI、Google、GitHub Copilot、OpenRouter；
- **模型** 是这个 Provider 下的具体型号和推理档位。

同一个模型 ID 可能通过不同认证方式出现。Pi 把认证、模型目录、思考等级和会话状态分开处理，所以换模型不需要重写 Agent 循环。

分开处理带来三个直接好处：换 Provider 要改的只是用哪份凭据、连哪个端点；换模型只改模型 ID；思考等级由 `/thinking` 单独决定，和模型选择各走各的。会话状态与这些都无关，来回换不会把已经积累的上下文弄丢。

Pi 1.5.0 已经内置了 MiniMax 的两个 Provider：`minimax-cn`（国内端点 `https://api.minimaxi.com/anthropic`，读 `MINIMAX_CN_API_KEY`）和 `minimax`（国际端点 `https://api.minimax.io/anthropic`，读 `MINIMAX_API_KEY`），内置模型有 `MiniMax-M3.1-Flash`、`MiniMax-M3`、`MiniMax-M2.7`、`MiniMax-M2.7-highspeed`。本章默认走 `minimax-cn`。

两个 Provider 的配置方式完全一样；按本章示例跑之前，先确认 `MINIMAX_CN_API_KEY` 已经就位。

## 选择模型的三种方式

### 交互式选择

```text
/login
/model
/thinking
```

`/model` 选择模型，`/thinking` 选择当前模型支持的推理等级。快捷键和可用等级会因终端与模型能力变化，输入 `/hotkeys` 查看当前绑定。

### 启动参数

```bash
pi --provider anthropic --model MODEL_ID
pi --model openai/gpt-4o
pi --model minimax-cn/MiniMax-M3.1-Flash
pi --list-models anthropic
```

这几条命令覆盖了两种写法：Provider 和模型分开指定，或者合成一个参数（模型 ID 里带上 Provider 前缀）。`--list-models` 不启动会话，只列出某个 Provider 下当前可用的模型目录，具体名字会随版本变动。

无头任务建议把 Provider、模型和信任策略写在命令行里，避免“换一台 CI 机器就选到另一个模型”：

```bash
pi -p "只读检查并给出失败原因" \
  --no-session \
  --approve \
  --provider anthropic \
  --model MODEL_ID
```

命令行参数比设置文件里的默认值优先，所以同一份设置文件换到另一台机器上也不会悄悄换成别的模型；`--approve` 则把项目信任也固定下来，不依赖交互弹窗。

### 设置文件

`~/.pi/agent/settings.json` 或项目 `.pi/settings.json` 可以指定默认值：

```json
{
  "defaultProvider": "anthropic",
  "defaultModel": "MODEL_ID",
  "defaultThinkingLevel": "medium"
}
```

项目设置要配合项目信任使用。不要为了让 CI 省掉一个参数，就把带有未知扩展的项目目录永久设置成 always trust。

## Provider 认证来源

Pi 常见的凭据来源有三层：

1. `/login` 产生的订阅或 API Key 凭据；
2. 启动前的环境变量；
3. `~/.pi/agent/auth.json` 中已保存的认证信息。

前两层都是把凭据放进这次运行的进程里，区别是一个由 `/login` 写入并保存进 `auth.json`，一个由你在 shell 里设置；第三层是已经落盘的认证信息，换终端、换机器都还在。

Provider 和环境变量的完整清单会变化，请以 [官方 Providers 文档](https://pi.dev/docs/latest/providers) 为准。使用云 Provider（Bedrock、Azure、Vertex）或本地 `llama.cpp` 时，还要配置对应的区域、端点和凭据。

## `models.json` 与自定义模型

如果官方目录里没有你的兼容端点，可以在 `~/.pi/agent/models.json` 增加模型描述，再用 `modelOverrides` 调整上下文窗口、思考等级或价格信息。不要把“模型名称”当成“它一定支持某种能力”：工具调用、图片、思考等级和缓存字段要按实际端点验证。

配置写对不等于真的能用。自定义模型之后要实际跑一次工具调用、一次带思考等级的请求，确认端点接受这些字段，再把它放进正式任务。

一个选型表：

| 场景 | 首先看什么 | 常见做法 |
| :--- | :--- | :--- |
| 普通代码修改 | 工具调用稳定性 | 中等思考等级，默认工具集 |
| 长仓库审查 | 上下文窗口、缓存 | 开启只读工具，控制输出，必要时压缩 |
| CI 标签或摘要 | 成本和稳定性 | `-p --no-session`，固定模型和超时 |
| 复杂重构 | 推理能力与上下文 | 更高思考等级，先只读计划再写入 |
| 本地隐私任务 | 数据是否出机 | 本地模型或隔离环境，关闭分享 |

这张表可以这样读：普通代码修改主要看工具调用稳不稳，中等思考等级加默认工具集通常就够；长仓库审查受上下文窗口和缓存限制，所以要开只读工具、控制输出，必要时压缩；CI 标签或摘要更在意成本和稳定性，用 `-p --no-session` 并固定模型和超时；复杂重构要更高的推理能力和更大的上下文，先只读出计划再写入；本地隐私任务先问数据是否出机，用本地模型或隔离环境，并关闭分享。

## 版本变化怎么读

Pi 1.5 的官网文档已经把安装、模型、会话、扩展、MCP、JSON 和 RPC 分成独立页面。具体模型名、默认模型和 CLI 选项会继续变动，不要把教程里的某个模型 ID 当成永久值。升级前后对照 [coding-agent 变更记录](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/CHANGELOG.md)，并在本机用 `/model` 或 `pi --list-models <provider>` 确认可用目录。

生产流水线应固定 Pi、Node、Provider 和模型，并在升级后重新跑一次 JSON / RPC 冒烟任务。

升级后再跑一次冒烟任务，是因为变更多半落在 CLI 选项和模型目录这两处：前者会让脚本直接报错，后者更麻烦——脚本不报错，只是安静地选了另一个模型。

## 从 Claude Code / Cursor 迁移到 Pi

### 先迁移项目规则

Pi 会加载 `AGENTS.md` 和 `CLAUDE.md`，所以已有的项目规则通常可以直接沿用。建议先做三件事：

1. 把只针对 Claude Code 的命令名改成通用描述；
2. 检查规则里有没有假设“每次工具调用前会弹确认”；
3. 把 `npm test`、危险路径和不可触碰的环境写成可执行的清单。

第二条最容易被忽略：Pi 默认不在每次工具调用前弹确认，规则里如果写了“先问我”，模型看不到那个弹窗，也就无从等你。

### 常见命令对照

| 目的 | Pi | 说明 |
| :--- | :--- | :--- |
| 新建会话 | `/new` | 或启动时用 `--no-session` 做临时会话 |
| 恢复会话 | `/resume`、`pi --continue` | 选择或继续最近会话 |
| 切换模型 | `/model` | CLI 里用 `--provider` / `--model` |
| 压缩上下文 | `/compact` | 可以附带希望保留的重点 |
| 查看分支 | `/tree` | 在同一会话树中导航 |
| 复制工作 | `/fork`、`/clone` | 新文件或新活动分支 |
| 导出 | `/export` | HTML 或 JSONL |
| 共享 | `/share` | 先检查是否包含敏感内容 |

对照表按用途查就行：开新会话用 `/new`，临时跑一次用 `--no-session`；恢复时 `/resume` 是从列表里挑，`pi --continue` 是接着最近一次；换模型在界面里用 `/model`，在脚本里用 `--provider` / `--model`；上下文太长用 `/compact`，可以附带想保留的重点；想比较不同走法用 `/tree`，想在同一份工作上分叉用 `/fork`、`/clone`；导出用 `/export`，得到 HTML 或 JSONL；分享用 `/share`，但先检查内容里有没有敏感信息。

### MCP 怎么办

官网当前已经把 MCP 连接列为 Pi 的官方文档路径。迁移时先看 [Connect MCP Servers](https://pi.dev/docs/latest/mcp)，再决定是直接配置 MCP，还是把少量操作写成 Pi Extension 工具。

无论选哪条路，都要把 MCP 服务器当成外部程序审查：固定来源和版本，单独管理网络与凭据，并确认项目是否被信任。不要因为工具列表能自动出现，就把任意服务器当成可信代码加载。

## Provider 选择的最小实验

在同一个小任务上比较两个 Provider：

```bash
pi -p "只读列出 src/ 下的入口文件并说明依据" \
  --no-session --no-approve \
  --provider anthropic --model MODEL_ID

pi -p "只读列出 src/ 下的入口文件并说明依据" \
  --no-session --no-approve \
  --provider openai --model gpt-4o
```

两条命令只有 Provider 和模型不同，提示和其余参数完全一致，差异才能归到模型自己身上。

只比较最终文本还不够，至少记录：工具调用是否正确、失败后能否恢复、耗时、输入输出 Token、费用和是否读到了不该读的文件。

这段实验的可运行版本是 [`code/s05_provider_compare.mjs`](code/s05_provider_compare.mjs)：两个模型的 ID 可以写在 `code/.env` 的 `PI_DEMO_MODEL` / `PI_DEMO_MODEL_ALT` 里（也可以用命令行参数覆盖），任务提示用 `PI_COMPARE_TASK` 覆盖（脚本默认是"只读列出当前目录下的 .mjs 和 .ts 示例文件并说明依据"，与上面手工示例不同），换成你自己的提示即可。脚本会自动对比耗时、工具调用、Token 和费用，并附一张人工打分清单。

## 官方资料

- [Providers（官方）](https://pi.dev/docs/latest/providers)
- [Models（官方）](https://pi.dev/docs/latest/models)
- [从 Claude Code / Cursor 迁移（中文教程）](https://piagent.fyi/zh/guides/switching-from-claude-code/)
- [Provider 与模型配置（中文教程）](https://piagent.fyi/zh/guides/providers-and-models/)
- [Pi coding-agent 变更记录](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/CHANGELOG.md)
