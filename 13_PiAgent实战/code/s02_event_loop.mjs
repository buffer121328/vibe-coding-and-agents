/**
 * s02 —— 对应 13.2《核心概念与智能体循环》
 *
 * 干什么：跑一条只读任务，把"提示 → 模型 → 工具 → 结果 → 下一轮"的
 *        事件流打印成一张时间线，让你亲眼看见智能体循环长什么样。
 * 怎么跑：
 *   node s02_event_loop.mjs
 *   node s02_event_loop.mjs "你自己的只读任务描述"
 *
 * 事件名和语义均按 Pi 1.5 官方 JSON 事件文档整理：
 *   agent_start → turn_start → tool_execution_start/end → message_end →
 *   agent_end → agent_settled
 * 注意：message_update 只有增量，完整的 assistant 消息要等 message_end；
 *      agent_end 只是"一轮底层运行结束"，agent_settled 才是"没有剩余自动工作"。
 */

import { spawn } from "node:child_process";
import { loadEnv, demoModelCliArgs } from "./env.mjs";

loadEnv(); // 读 .env：PI_DEMO_MODEL 配了就指定模型，没配用默认

const prompt =
  process.argv.slice(2).join(" ") ||
  "列出当前目录中的 Markdown 文件，并用一句话说明每份的用途。不要修改文件。";

console.log(`任务：${prompt}\n`);
console.log("时间线（事件 ← 说明）：");

const child = spawn(
  "pi",
  ["--mode", "json", "--no-session", "--no-approve", "--tools", "read,grep,find,ls", ...demoModelCliArgs(), prompt],
  { stdio: ["ignore", "pipe", "inherit"] },
);

// 和 13.8 的 RPC 客户端一样：只按 LF（\n）切行，不用 node:readline
// （readline 会把 U+2028/U+2029 等 Unicode 行分隔符也当边界，不符合协议）
let buffer = "";
let finalText = "";

function describe(event) {
  switch (event.type) {
    case "agent_start":
      return "Agent 开跑";
    case "turn_start":
      return "新一轮：组装上下文，请求模型";
    case "message_start":
      return `模型开始输出（role=${event.message?.role ?? "?"}）`;
    case "tool_execution_start":
      return `调用工具 ${event.toolName ?? "?"}，参数 ${JSON.stringify(event.args ?? event.input ?? {})}`;
    case "tool_execution_end":
      return `工具 ${event.toolName ?? "?"} 返回${event.isError ? "（这次出错了）" : ""}`;
    case "message_end": {
      const text = (event.message?.content ?? [])
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
      if (event.message?.role === "assistant" && text) finalText = text;
      return `一条完整消息落定（role=${event.message?.role ?? "?"}，${text.length} 字）`;
    }
    case "turn_end":
      return "本轮结束";
    case "agent_end":
      return "底层 Agent 运行结束（注意：重试/压缩/排队消息还可能继续）";
    case "agent_settled":
      return "会话安定：没有剩余自动工作了";
    default:
      return null; // 其他事件（增量流等）不打扰时间线
  }
}

function consumeLine(line) {
  if (!line) return;
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    console.error("[warn] 解析失败的一行：", line.slice(0, 120));
    return;
  }
  const note = describe(event);
  if (note) console.log(`  ${event.type.padEnd(22)} ← ${note}`);
}

child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline).replace(/\r$/, "");
    buffer = buffer.slice(newline + 1);
    consumeLine(line);
    newline = buffer.indexOf("\n");
  }
});

child.once("close", () => {
  console.log("\n==== 最终回答 ====");
  console.log(finalText || "（这次没有产出文本）");
  console.log("==================");
});
