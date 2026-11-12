/**
 * s07 —— 对应 13.7《子 agent 与任务委派》
 *
 * 干什么：不装官方 subagent 扩展，先用 spawn + JSON 模式做个最小委派器，
 *        体会"子 Pi 进程"到底做了什么：独立上下文、独立工具集、结果压缩回传。
 * 怎么跑：
 *   node s07_scout_delegator.mjs                 # 并行派两个侦察任务
 *   node s07_scout_delegator.mjs "你的只读任务"   # 单个任务
 *
 * 想要完整的 single / parallel / chain 能力，优先从官方 subagent 扩展改：
 *   https://github.com/earendil-works/pi/tree/main/packages/coding-agent/examples/extensions/subagent
 * （官方参考实现：最多 8 个任务、最多 4 个并发、单任务回传上限 50 KiB，
 *   chain 模式用 {previous} 占位符接上一步输出。）
 *
 * 这里的最小版只做一件事：跑一个只读子任务，把最终文本带回来。
 * 真实项目还要加超时、AbortSignal、输出上限和子进程清理——都标了 TODO。
 */

import { spawn } from "node:child_process";
import { loadEnv, demoModelCliArgs } from "./env.mjs";

loadEnv(); // 读 .env：PI_DEMO_MODEL 配了就指定子 agent 的模型

/** 跑一个只读侦察子任务，返回它的最终回答 */
export async function runScout(task, { timeoutMs = 300_000 } = {}) {
  const child = spawn(
    "pi",
    [
      "--mode", "json",
      "--no-session",
      "--no-approve",
      "--tools", "read,grep,find,ls", // 子 agent 只给只读工具，权限最小化
      ...demoModelCliArgs(),
      task,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );

  // TODO 真实项目：用 AbortSignal + setTimeout 在超时时 child.kill()
  void timeoutMs;

  let finalText = "";
  let buffer = "";

  // 只按 LF 切行（原因见 13.8），不用 node:readline
  for await (const chunk of child.stdout) {
    buffer += chunk.toString("utf8");
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line) {
        const event = JSON.parse(line);
        if (event.type === "message_end") {
          // TODO 真实项目：对超过 50 KiB 的输出截断并标记，防止撑爆父上下文
          finalText = (event.message.content ?? [])
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("\n");
        }
      }
      newline = buffer.indexOf("\n");
    }
  }

  const exitCode = await new Promise((resolve) => child.once("close", (code) => resolve(code ?? 1)));
  if (exitCode !== 0) throw new Error(`scout 退出码 ${exitCode}：${task}`);
  return finalText;
}

// ---------- 演示：单任务 vs 并行 ----------
const cliTask = process.argv.slice(2).join(" ");

if (cliTask) {
  console.log(await runScout(cliTask));
} else {
  console.log("并行派两个侦察任务（父会话只需要两张采购单，不要整条街的闲聊）：\n");
  const [a, b] = await Promise.all([
    runScout("只读扫描：这个仓库的入口文件是哪个？给出文件路径和证据。"),
    runScout("只读扫描：这个仓库用了哪些 npm 依赖？只列 package.json 里的要点。"),
  ]);
  console.log("== 侦察 A ==\n" + a);
  console.log("\n== 侦察 B ==\n" + b);
  console.log("\n父会话拿到的是压缩后的结论。注意权衡：启动子进程、传 JSON、");
  console.log("汇总结果都有成本——一次 grep 就能答的问题，别委派。");
}
