/**
 * s08 —— 对应 13.8《RPC、JSON 与 SDK》（SDK 自定义工具部分）
 *
 * 干什么：宿主侧给 AgentSession 挂自定义工具。
 *        扩展侧用 pi.registerTool()，SDK 侧用 defineTool() + customTools，
 *        参数 schema、返回值和错误规则完全一样。
 * 怎么跑：
 *   node s08_sdk_custom_tool.mjs
 *
 * 注意安全边界：宿主进程的权限就是工具的权限。
 * SDK 不会自动给 customTools 加沙箱——宿主能读数据库，工具就能读数据库。
 */

import { Type } from "typebox";
import {
  createAgentSession,
  defineTool,
  ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { loadEnv, resolveDemoModel, demoThinkingLevel } from "./env.mjs";

loadEnv(); // 读 .env：认证密钥 + 可选的 PI_DEMO_MODEL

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

// noTools: "builtin" 关掉内置工具（read/bash/edit/write…），
// 只留自己给的工具——需要严格边界时就该这么配
const modelRuntime = await ModelRuntime.create();
const { session } = await createAgentSession({
  model: resolveDemoModel(modelRuntime),
  modelRuntime,
  thinkingLevel: demoThinkingLevel(),
  noTools: "builtin",
  customTools: [now],
  sessionManager: SessionManager.inMemory(),
});

try {
  await session.prompt("调用 current_time 告诉我现在的时间");
  process.stdout.write("\n");
} finally {
  session.dispose();
}
