/**
 * s06 —— 对应 13.6《扩展与自定义工具》
 *
 * 干什么：最小但完整的扩展示例——注册一个斜杠命令 + 一个工具，
 *        再把四个最常用的事件钩子各演示一遍：
 *          before_agent_start   → 按输入追加一条系统提示片段
 *          tool_result          → 给工具结果盖个审计章
 *          agent_before_settle  → Agent 收工前的"最后补一句"机会（带保险丝）
 *          session_shutdown     → 释放长驻资源（幂等清理）
 * 怎么跑：
 *   pi --no-extensions --extension ./s06_hello_extension.ts
 *   然后试：/hello 小明
 *          现在几点了？        （触发 current_time 工具）
 *
 * 事件合同按 Pi 1.5 类型定义核对过。两个教训写在代码里：
 *   - 工厂函数只注册能力，别在这里开长驻进程；长资源放 session_start 开、
 *     session_shutdown 关；
 *   - agent_before_settle 的 continue 一定要有条件，否则就是死循环。
 */

import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function helloExtension(pi: ExtensionAPI): void {
  // ---------- 斜杠命令：handler 第一个参数是 args（字符串），不是名字 ----------
  pi.registerCommand("hello", {
    description: "显示一条问候",
    handler: async (args, ctx) => {
      ctx.ui.notify(`你好，${args.trim() || "世界"}！`, "info");
    },
  });

  // ---------- 简单工具：返回 ISO 时间 ----------
  pi.registerTool({
    name: "current_time",
    label: "Current Time",
    description: "返回宿主机当前时间（ISO 格式）。只读。",
    parameters: Type.Object({}),
    async execute() {
      return {
        content: [{ type: "text", text: new Date().toISOString() }],
        details: {},
      };
    },
  });

  // ---------- before_agent_start：按输入追加规则 ----------
  pi.on("before_agent_start", async (event) => {
    if (event.messageType === "user" && event.prompt.includes("生产")) {
      return {
        systemPrompt: `${event.systemPrompt}\n\n生产环境操作必须先给出计划并等待确认。`,
      };
    }
    // 提醒：返回 systemPrompt 是"整段替换"，会丢掉 Pi 自带的工具说明；
    // 真要长期改提示，优先用 AGENTS.md 或结构化 prompt sections。
  });

  // ---------- tool_result：审计盖章（不改内容，只记录） ----------
  pi.on("tool_result", async (event, ctx) => {
    if (ctx.hasUI) {
      ctx.ui.setStatus("hello-audit", `[审计] ${event.toolName} → ${event.isError ? "失败" : "成功"}`);
    }
    // 多个处理器按注册顺序串起来，后一个能看到前一个的修改；
    // 想脱敏就在这里改 event.content。
  });

  // ---------- agent_before_settle：收工前最后补一句（带保险丝） ----------
  // 合同：返回 { entries, continue }，entries 是"要追加的条目草稿"，
  // continue: true = 请求再来一轮模型调用。
  const EXTRA_ROUND_LIMIT = 1;
  let extraRounds = 0;
  pi.on("agent_before_settle", async (event) => {
    const wantSummary = event.context.contextMessages.some((message) =>
      JSON.stringify(message).includes("补充总结"),
    );
    if (wantSummary && extraRounds < EXTRA_ROUND_LIMIT && event.context.canContinue) {
      extraRounds += 1;
      return {
        entries: [
          {
            type: "custom_message",
            customType: "hello-follow-up",
            content: [{ type: "text", text: "请再补一段 50 字以内的总结。" }],
            display: true,
          },
        ],
        // 没有上面的计数器，一个无条件的 continue: true 就是死循环
        continue: true,
      };
    }
  });

  // ---------- session_shutdown：幂等清理长驻资源 ----------
  const timer = setInterval(() => {
    // 假装这是心跳/缓存刷新等长驻资源
  }, 60_000);
  timer.unref?.();
  pi.on("session_shutdown", async () => {
    clearInterval(timer); // 幂等：重复调用也安全
  });
}
