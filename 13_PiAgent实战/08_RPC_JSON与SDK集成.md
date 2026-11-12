# 13.8 RPC、JSON 与 SDK：把 Pi 嵌进另一个程序

> **本节示例**：[`code/s08_sdk_minimal.mjs`](code/s08_sdk_minimal.mjs)、[`code/s08_sdk_custom_tool.mjs`](code/s08_sdk_custom_tool.mjs)、[`code/s08_rpc_client.mjs`](code/s08_rpc_client.mjs)。

> **继续拆到底层**：[13.13](13_底层架构与源码地图.md) 解释多种入口为什么共用会话内核；[13.14](14_Agent循环与工具调度原理.md) 解释运行与 settled 边界；[13.15](15_模型适配与流式消息原理.md) 区分模型事件、SDK 快照与 JSON 增量。

## 三种非交互入口

| 入口 | 形态 | 适合 |
| :--- | :--- | :--- |
| `-p` / `--print` | 一次提示，输出回答 | shell、Git hook、简单 CI |
| `--mode json` | 一次会话，持续输出 JSONL 事件 | 日志、监控界面、批处理 |
| `--mode rpc` | stdio 上的有状态多回合协议 | IDE、自定义 UI、长驻编排 |

三种入口都跳过 TUI 的交互式信任弹窗，所以脚本要自己给出 `--approve` 或 `--no-approve`。

共同点是都没有交互界面。信任弹窗是 TUI 里的东西，非交互模式下弹不出来，所以批准策略必须由命令行参数给出来。

## Print：一条命令接入

```bash
pi -p "只读分析当前仓库的启动命令" \
  --no-session --no-approve
```

退出码是自动化的第一条信号：非零表示 Pi 没能完成这次运行。CI 中固定 Provider、模型和 Node 版本，并把 stdout（答案）与 stderr（诊断）分开收集。

退出码之所以排第一，是因为它是这个入口唯一不需要解析就有的结论：答案文本可能为空、可能格式不固定，但退出码是稳定的。固定 Provider 和模型，是为了让同一份输入在不同机器上得到可比的结果；Node 版本同样要固定，扩展和 SDK 的行为可能随运行时版本变化。stdout 与 stderr 分开，是因为 stdout 里是要拿去用的答案。

## JSON：事件流不是最终答案流

```bash
pi --mode json "列出 TypeScript 的入口文件" > session.jsonl
```

首条通常是 session header，随后是 agent、turn、message 和 tool 事件。关键事件：

```json
{"type":"agent_start"}
{"type":"turn_start"}
{"type":"tool_execution_start","toolName":"find","toolCallId":"call-1","args":{"pattern":"*.ts"}}
{"type":"tool_execution_end","toolName":"find","toolCallId":"call-1","isError":false,"result":{"content":[{"type":"text","text":"..."}]}}
{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"入口是 ..."}]}}
{"type":"agent_end","messages":[]}
{"type":"agent_settled"}
```

这三个事件的判断依据各不相同。`message_update` 只携带新到的片段，只适合往前端追加显示；`message_end` 带的是整条 assistant 消息，要存档就得等它。`agent_end` 也不一定代表完全结束——它是循环层面的结束，自动重试、压缩恢复和排队消息还可能继续；`agent_settled` 才是会话层确认当前运行没有后续自动工作的信号。

用 `jq` 提取最终文本：

```bash
pi --mode json "解释这个正则" 2>/dev/null \
  | jq -r 'select(.type == "message_end")
      | .message.content[]?
      | select(.type == "text")
      | .text'
```

## RPC：有状态的 JSONL 协议

启动：

```bash
pi --mode rpc --no-session --no-approve
```

发送一行请求：

```json
{"id":"req-1","type":"prompt","message":"你好，请只读检查 README.md"}
```

对应响应只表示“请求已接收、已排队或已处理”（`data.disposition` 会告诉你是哪种）：

```json
{"id":"req-1","type":"response","command":"prompt","success":true,"data":{"disposition":"started"}}
```

真正的文本和工具事件会随后异步流出。这里最容易误解的是 response 和产出的关系：response 回的是"这条命令我收到了没有"，不是"这件事做完了没有"；`data.disposition` 有三种取值——`started` 表示已经开始跑，`queued` 表示已接受但尚未开始，`handled` 表示当场处理掉了。实际产出走事件流，所以客户端要同时准备两套处理：一套认 `response` 的 `id` 做配对，一套认事件流。

接收之后的失败不会再为同一个 `id` 补第二条 response，而是通过正常事件流报告。客户端不能靠"有没有收到 response"判断成功，也不能等第二条 response——失败信息在事件流里。

### 严格的分帧规则

RPC 是 JSON Lines，但只认 LF（`\n`）分隔：

1. 一行一个 JSON 对象；
2. 可选去掉行尾 `\r`；
3. 不要按 U+2028 / U+2029 分割；
4. stdout 只放协议，日志放 stderr；
5. 持续读取 stdout，否则管道缓冲区满后 Pi 会卡住。

每条规则都对应一类具体的故障。一行一个 JSON 对象是分帧的基本单位。行尾的 `\r` 来自 Windows 风格换行，去掉它 JSON 解析才不会出问题。Unicode 里的行分隔符看着像换行，但协议只认 LF，按它们切会把一条 JSON 切成两半。stdout 只放协议，保证这一条通道干净。持续读取 stdout 是流控问题：缓冲区满了写端就阻塞，Pi 会停在那里等你读。

Node 自带 `readline` 会把部分 Unicode 行分隔符也当成边界，不符合协议。随书 [`code/s08_rpc_client.mjs`](code/s08_rpc_client.mjs) 使用字符串缓冲区只寻找 `\n`。

## RPC 的几类命令

### 提示与队列

```json
{"id":"p1","type":"prompt","message":"先列出问题，再开始修改"}
{"type":"steer","message":"停止当前方向，改查测试失败原因"}
{"type":"follow_up","message":"完成后再生成变更摘要"}
{"type":"abort"}
```

Agent 正在流式输出时，新提示必须带 `streamingBehavior`：

```json
{"type":"prompt","message":"补充检查安全配置","streamingBehavior":"followUp"}
```

- `steer`：当前工具回合结束后，在下一次模型请求前插入；
- `followUp`：等当前 Agent 完全停下后再发送。

正因为流式输出期间消息的归属有歧义——现在插进去，还是排到后面——这时候新发提示必须显式说明用哪一种，`streamingBehavior` 就是这个声明。少了它，Pi 无法判断这条消息的意图。

### 状态与会话

```json
{"id":"s1","type":"get_state"}
{"id":"m1","type":"get_messages"}
{"id":"t1","type":"get_tree"}
{"id":"c1","type":"compact","customInstructions":"保留失败测试和已改文件"}
{"id":"n1","type":"new_session"}
```

还可以 `set_model`、`cycle_model`、`set_thinking_level`、`set_session_name`、`fork`、`clone`、`export_html`。

### UI 原语

当 RPC 由一个交互式父进程驱动时，扩展里的 `select`、`confirm`、`input`、`editor`、`notify`、`setStatus`、`setWidget` 和 `setTitle` 可以转发给父 UI；纯 JSON / print 模式没有终端 UI，扩展要检查 `ctx.mode` 和 `ctx.hasUI`。

### 从 Bash 里读取当前运行状态

Pi 在执行内置 `bash` 工具时会注入这些环境变量：

```bash
printf '%s/%s\n' "$PI_PROVIDER" "$PI_MODEL"
printf 'reasoning=%s session=%s\n' "$PI_REASONING_LEVEL" "$PI_SESSION_ID"
```

常用字段是 `PI_SESSION_ID`、`PI_SESSION_FILE`、`PI_PROVIDER`、`PI_MODEL` 和 `PI_REASONING_LEVEL`。它们比让模型猜系统提示词里的当前模型更可靠；通过进程内 SDK 嵌入时不会自动设置这些子进程变量。

## TypeScript SDK：进程内嵌入

如果宿主本身是 Node.js / Bun，优先使用官方 SDK，避免再 fork 一个 `pi` 子进程：

```javascript
import { createAgentSession } from "@earendil-works/pi-coding-agent";

const { session } = await createAgentSession({
  tools: ["read", "grep", "find", "ls"],
});

try {
  session.subscribe((event) => {
    if (
      event.type === "message_update" &&
      event.assistantMessageEvent.type === "text_delta"
    ) {
      process.stdout.write(event.assistantMessageEvent.delta);
    }
  });

  await session.prompt("列出当前目录的 Markdown 文件，并解释它们的用途");
  console.log("\n--- done ---");
} finally {
  session.dispose();
}
```

SDK 默认使用当前工作目录、用户配置、已发现的上下文文件、技能和扩展。如果宿主需要更严格的边界，可以传 `cwd`、`SessionManager.inMemory()`、`resourceLoader` 和工具白名单。

要指定具体模型，先建一个 `ModelRuntime`（它管模型目录和凭据，`auth.json`、`models.json`、环境变量都认），用 `getModel(provider, id)` 解析出模型对象再传给 `model`：

```javascript
const modelRuntime = await ModelRuntime.create();
const model = modelRuntime.getModel("anthropic", "claude-sonnet-4-5");
const { session } = await createAgentSession({ model, modelRuntime });
```

随书 [`code/s08_sdk_minimal.mjs`](code/s08_sdk_minimal.mjs) 就是这么干的：模型 ID 写在 `code/.env` 的 `PI_DEMO_MODEL` 里，脚本自己解析。

## SDK 自定义工具

扩展侧用 `pi.registerTool()`；SDK 宿主侧用 `defineTool()` + `customTools`。两者的参数 schema、返回值和错误规则相同：

```javascript
import { Type } from "typebox";
import {
  createAgentSession,
  defineTool,
  SessionManager,
} from "@earendil-works/pi-coding-agent";

const now = defineTool({
  name: "current_time",
  label: "Current Time",
  description: "Return the host clock in ISO format.",
  parameters: Type.Object({}),
  async execute() {
    return {
      content: [{ type: "text", text: new Date().toISOString() }],
      details: {},
    };
  },
});

const { session } = await createAgentSession({
  noTools: "builtin",
  customTools: [now],
  sessionManager: SessionManager.inMemory(),
});

try {
  await session.prompt("调用 current_time 告诉我现在的时间");
} finally {
  session.dispose();
}
```

宿主进程的权限就是工具的权限。SDK 并不会自动给 `customTools` 加沙箱；如果宿主能访问数据库，你的工具也能访问数据库。

## 自定义 RPC 客户端的最小骨架

```javascript
import { spawn } from "node:child_process";

const child = spawn("pi", ["--mode", "rpc", "--no-session", "--no-approve"], {
  stdio: ["pipe", "pipe", "inherit"],
});

let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, i).replace(/\r$/, "");
    buffer = buffer.slice(i + 1);
    if (!line) continue;
    const event = JSON.parse(line);
    if (event.type === "message_end") console.log(event.message);
  }
});

child.stdin.write(JSON.stringify({
  id: "req-1",
  type: "prompt",
  message: "只读列出当前目录的文件",
}) + "\n");
```

生产版还要维护请求 ID、处理 `response.success`、等待 `agent_settled`、响应 `SIGINT`、限制子进程生命周期并在退出时关闭 stdin。随书客户端已经封装了这些基本步骤。

## CI 集成建议

```yaml
- uses: actions/setup-node@v7
  with:
    node-version: 22
- run: npm ci --ignore-scripts
- name: Ask Pi for a label
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
  run: |
    set -e
    pi -p "给这个变更生成一句标签" \
      --no-session \
      --approve \
      --provider anthropic \
      --model MODEL_ID
```

CI 中不要依赖交互式命令、隐式模型选择或工作区里未审查的项目扩展；日志里也不要直接打印凭据和完整工具输出。

## 官方资料

- [JSON Event Stream（官方）](https://pi.dev/docs/latest/json)
- [RPC（官方）](https://pi.dev/docs/latest/rpc)
- [RPC Commands（官方）](https://pi.dev/docs/latest/rpc-commands)
- [SDK（官方）](https://pi.dev/docs/latest/sdk)
- [Pi 的 RPC 与 JSON 模式（中文教程）](https://piagent.fyi/zh/guides/rpc-and-json-mode/)
