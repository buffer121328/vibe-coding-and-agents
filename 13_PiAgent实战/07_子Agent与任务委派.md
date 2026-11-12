# 13.7 子 agent 与任务委派

> **本节示例**：[`code/s07_scout_delegator.mjs`](code/s07_scout_delegator.mjs) + [`code/s07_agents/`](code/s07_agents/) —— 简化委派器与四个角色定义。

## 子 agent 解决什么问题

父会话负责做决定，子 agent 负责做一段有边界的调查。它们不是同一个上下文里多开几个角色，而是启动**独立的 Pi 进程**：有自己的上下文窗口、工具集合、模型选择和输出上限。

隔离带来三个具体好处。子 agent 的中间过程不占父会话的上下文——它翻了多少文件、试错了多少轮，父会话都看不到，父会话只拿到整理好的结论。子 agent 的工具集合是单独的，所以一个只读侦察的子 agent 在机制上就写不了文件，不依赖提示词去约束它。模型选择也是单独的，调查用便宜的模型，判断留给父会话的强模型。

子 agent 适合：

- 只读扫描几十个文件；
- 并行比较多个模块；
- 先侦察、再规划、最后实现；
- 让独立评审员检查计划或 diff。

这四种情况有一个共同点：工作量在子 agent 那边是明确的、有边界的，而交回父会话的东西可以压缩成一份结论。

简单问答、一次 `grep`、单文件小修复不值得委派。启动子进程、传输 JSON、汇总结果本身都有成本。

成本来自三处：一次进程启动，一次完整的模型请求往返，还有把结果搬回父会话的开销。当子任务的产出比父会话已有的信息多不了多少时，这笔开销换不回东西。

## 官方扩展的三种模式

官方示例位于 [`packages/coding-agent/examples/extensions/subagent`](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/examples/extensions/subagent)。它注册一个 `task` 工具，参数决定三种模式：

### Single：单个任务

```json
{
  "agent": "scout",
  "task": "找出 src/ 中所有认证入口，只读扫描并返回文件路径和职责"
}
```

### Parallel：并行任务

```json
{
  "tasks": [
    { "agent": "scout", "task": "找模型定义" },
    { "agent": "scout", "task": "找 Provider 实现" },
    { "agent": "reviewer", "task": "找测试覆盖薄弱处" }
  ]
}
```

参考实现最多接受 8 个任务，同时最多运行 4 个子进程。单个任务返回给父会话的内容上限是 50 KiB，超过部分会截断并标记，防止并行结果把父上下文撑爆。

这三个数字各自管一件事。任务数是接口能接受的总量，超过会被拒绝；子进程数是同时运行的量，更多任务要等前面的子进程退出后才有位置。输出上限管的是单个任务回传给父会话的体积，被截掉的部分仍保留在工具的 details 里。

### Chain：串行链

```json
{
  "chain": [
    { "agent": "scout", "task": "画出登录流程" },
    { "agent": "planner", "task": "根据 {previous} 给出重构计划" },
    { "agent": "worker", "task": "按 {previous} 实现并运行检查" }
  ]
}
```

`{previous}` 是链式模式的关键：后一步的任务描述里写上这个占位符，运行时会用前一步的实际输出替换它。这让“根据查到的信息再决定”这种顺序依赖可以直接写在任务文本里，而不必由模型自己回忆上一轮说了什么。链式模式适合“先查证据、再规划、最后动手”；前一步传下来的是压缩过的版本，不是原始的完整会话，所以链条越长，每一步能依据的信息越少，也不会共享一整份父会话。

## Agent 定义：Markdown + frontmatter

用户级 agent 放在 `~/.pi/agent/agents/*.md`，项目级 agent 放在 `.pi/agents/*.md`。最小定义：

```markdown
---
name: scout
description: "只读侦察，返回压缩后的证据"
tools: [read, grep, find, ls]
model: claude-haiku-4-5
---

你是一名只读代码侦察员。检查用户指定的范围，返回文件路径、关键符号、证据和不确定点。不要修改文件，不要运行写操作。
```

frontmatter 的四个字段分别告诉调度器：叫什么、做什么、能用哪些工具、用哪个模型。正文是子 agent 的系统提示。

建议准备四个角色：

| 角色 | 工具 | 任务 |
| :--- | :--- | :--- |
| `scout` | `read`、`grep`、`find`、`ls` | 只读定位和证据收集 |
| `planner` | 只读工具 | 把证据变成分步方案 |
| `reviewer` | 只读工具 | 审查计划、风险和测试点 |
| `worker` | `read`、`write`、`edit`、`bash` | 只在范围明确后实现 |

## 项目级 agent 的信任边界

项目里的 `.pi/agents/*.md` 也是代码的一部分：它可以要求子 agent 读取文件、运行命令和修改工作树。官方扩展默认只发现用户级 agent；只有把 `agentScope` 设置为 `both` 或 `project` 才会加载项目级 agent。

启用前要确认：

- 仓库来源可信；
- agent 文件没有偷偷扩大范围；
- worker 的工具集合是最小必要集；
- 非交互模式下是否应直接拒绝项目级 agent；
- 父会话有 Git 检查点，能撤回子 agent 的修改。

## 子 agent 里的输出和用量

官方 TUI 会显示每个任务的：

- 状态和失败原因；
- 轮数、输入 / 输出 Token、缓存和成本；
- 当前模型和上下文占用；
- Ctrl+C 取消传播。

父会话拿到的是结构化结果，而不是“子进程的所有终端滚屏”。这让父模型更容易比较多个结果，也更容易在失败时给用户解释。

## 从零做一个简化委派器

如果不需要完整 UI，可以用 `spawn` + JSON 模式做最小原型：

```typescript
import { spawn } from "node:child_process";

export async function runScout(task: string): Promise<string> {
  const child = spawn("pi", [
    "--mode", "json",
    "--no-session",
    "--no-approve",
    "--tools", "read,grep,find,ls",
    task,
  ], { stdio: ["ignore", "pipe", "inherit"] });

  let finalText = "";
  let buffer = "";

  for await (const chunk of child.stdout) {
    buffer += chunk.toString("utf8");
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line) {
        const event = JSON.parse(line);
        if (event.type === "message_end") {
          finalText = (event.message.content ?? [])
            .filter((part: any) => part.type === "text")
            .map((part: any) => part.text)
            .join("\n");
        }
      }
      newline = buffer.indexOf("\n");
    }
  }

  const exitCode = await new Promise<number>((resolve) =>
    child.once("close", (code) => resolve(code ?? 1)),
  );
  if (exitCode !== 0) throw new Error(`scout exited with ${exitCode}`);
  return finalText;
}
```

这里刻意使用“只按 LF 切行”的读取器，原因见 [第 13.8 节](08_RPC_JSON与SDK集成.md)。真实项目还要加超时、AbortSignal、输出上限和子进程清理；想要完整的单 / 并行 / 链式能力，优先从官方 subagent 扩展改，而不是重新发明调度器。

## 什么时候不要委派

- 用户只问一个事实；
- 任务只需查看一个文件；
- 父会话已经有足够证据；
- 子任务需要频繁和用户确认；
- 委派结果会包含大段重复代码；
- 你没有能力撤回子 agent 的文件修改。

一个好的判断句是：**如果把这段工作压缩成一张清单，父会话会更清楚吗？** 如果不会，留在父会话里反而更简单。

## 官方资料

- [Subagent 官方示例](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/examples/extensions/subagent)
- [子 agent 与任务委派（中文教程）](https://piagent.fyi/zh/guides/subagents-and-delegation/)
- [扩展 API（官方）](https://pi.dev/docs/latest/extensions)

