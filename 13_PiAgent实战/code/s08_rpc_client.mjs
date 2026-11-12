/**
 * s08 —— 对应 13.8《RPC、JSON 与 SDK》（RPC 部分）
 *
 * 干什么：起一个无头 RPC 子进程，发一条提示，等到 agent_settled 再收工。
 * 怎么跑：
 *   node s08_rpc_client.mjs "解释这个仓库的入口文件"
 *
 * 三个协议细节都按官方 RPC 文档核对过：
 *   1. 严格 LF（\n）分帧：不用 node:readline，自己找 \n，
 *      可选去掉行尾 \r（readline 会把 U+2028/U+2029 也当边界，不符合协议）；
 *   2. response 只表示"请求已接收/排队/已处理"，真正的文本走事件流；
 *   3. 等 agent_settled 而不是 agent_end——后者只是一轮底层运行结束，
 *      重试、压缩恢复、排队消息还可能继续。
 */

import { spawn } from "node:child_process";
import { loadEnv, demoModelCliArgs } from "./env.mjs";

loadEnv(); // 读 .env：认证密钥和 PI_DEMO_MODEL 会随环境送给 Pi 子进程

const prompt = process.argv.slice(2).join(" ") || "只读列出当前目录的文件。";
const child = spawn("pi", [
  "--mode", "rpc",
  "--no-session",
  "--no-approve",
  "--tools", "read,grep,find,ls",
  ...demoModelCliArgs(),
], {
  stdio: ["pipe", "pipe", "inherit"], // 协议走 stdout，日志走 stderr
});

let buffer = "";
let finalText = "";
let settled = false;

function send(message) {
  child.stdin.write(`${JSON.stringify(message)}\n`);
}

function consumeLine(line) {
  if (!line) return;
  let event;
  try {
    event = JSON.parse(line);
  } catch (error) {
    console.error("[rpc] 无法解析 JSON 行：", line, error);
    return;
  }

  // response 只覆盖"命令有没有被接收"，失败也只报一次，不补第二条
  if (event.type === "response" && event.success === false) {
    console.error(`[rpc] ${event.command ?? "command"} 被拒绝`);
  }

  if (event.type === "tool_execution_start") {
    console.error(`[tool] ${event.toolName}`);
  }

  if (
    event.type === "message_end" &&
    event.message?.role === "assistant"
  ) {
    finalText = (event.message.content ?? [])
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("");
  }

  if (event.type === "agent_settled") {
    settled = true;
    process.stdout.write(`${finalText}\n`);
    child.kill();
  }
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

child.once("error", (error) => {
  console.error("[rpc] 启动失败：", error.message);
  process.exitCode = 1;
});

child.once("close", (code) => {
  if (!settled && code !== 0) process.exitCode = code ?? 1;
});

send({
  id: "chapter-13-prompt",
  type: "prompt",
  message: prompt,
});
