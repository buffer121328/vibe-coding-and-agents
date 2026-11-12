/**
 * s08 —— 对应 13.8《RPC、JSON 与 SDK》（SDK 进程内嵌入部分）
 *
 * 干什么：不 fork 子进程，直接在 Node 里开一个 AgentSession，
 *        订阅事件流、发一条提示、流式打印回答。
 * 怎么跑：
 *   node s08_sdk_minimal.mjs
 *
 * 它复用当前目录的凭据、模型、AGENTS.md 和已发现资源，
 * 但用内存会话（SessionManager.inMemory），退出后不留历史文件。
 */

import {
  createAgentSession,
  ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { loadEnv, resolveDemoModel, demoThinkingLevel } from "./env.mjs";

loadEnv(); // 读 .env：认证密钥 + 可选的 PI_DEMO_MODEL

// ModelRuntime 负责"模型目录 + 凭据"：auth.json、models.json 和环境变量它都认
const modelRuntime = await ModelRuntime.create();
const model = resolveDemoModel(modelRuntime); // 没配置就 undefined，用默认模型

const { session, modelFallbackMessage } = await createAgentSession({
  model,
  modelRuntime,
  thinkingLevel: demoThinkingLevel(),
  tools: ["read", "grep", "find", "ls"],
  sessionManager: SessionManager.inMemory(),
});

if (modelFallbackMessage) {
  console.error(`[model] ${modelFallbackMessage}`);
}

const unsubscribe = session.subscribe((event) => {
  // message_update 只带增量；text_delta 是文字流
  if (
    event.type === "message_update" &&
    event.assistantMessageEvent.type === "text_delta"
  ) {
    process.stdout.write(event.assistantMessageEvent.delta);
  }

  if (event.type === "tool_execution_start") {
    process.stderr.write(`\n[tool] ${event.toolName}\n`);
  }
});

try {
  await session.prompt(
    "只读检查当前目录，列出 README.md、package.json 和主要源码目录，并说明它们的作用。",
  );
  process.stdout.write("\n");
} finally {
  unsubscribe();
  session.dispose();
}
