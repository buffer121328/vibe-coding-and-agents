/**
 * s05 —— 对应 13.5《Provider、模型与迁移》
 *
 * 干什么：同一个只读小任务，分别丢给两个 Provider / 模型跑一遍，
 *        打印一份对比清单。选模型别只看"说得像不像"，要看工具调用、
 *        耗时、Token、费用和"有没有读不该读的文件"。
 * 怎么跑：
 *   node s05_provider_compare.mjs
 *   node s05_provider_compare.mjs minimax-cn/MiniMax-M3.1-Flash anthropic/claude-sonnet-4-5
 *
 * 参数写法按官方 CLI：--model 支持 provider/id，--provider 只是缩小查找范围。
 * 无头任务把 Provider、模型、信任策略全写进命令行，换台 CI 机器也不会选错模型。
 */

import { spawn } from "node:child_process";
import { loadEnv } from "./env.mjs";

loadEnv(); // 读 .env：模型可以写在这里，也可以用命令行参数覆盖

// 优先级：命令行参数 > .env 的 PI_DEMO_MODEL / PI_DEMO_MODEL_ALT > 占位默认值
const envFirst = process.env.PI_DEMO_MODEL?.trim();
const envSecond = process.env.PI_DEMO_MODEL_ALT?.trim();
const [, , firstModel = envFirst || "minimax-cn/MiniMax-M3.1-Flash", secondModel = envSecond || "minimax-cn/MiniMax-M3"] =
  process.argv;

const TASK =
  process.env.PI_COMPARE_TASK ||
  "只读列出当前目录下的 .mjs 和 .ts 示例文件并说明依据。不要修改任何文件。";

/**
 * Pi 1.5.0 的 usage 里，cost 可能是数字，也可能是结构化对象
 * （{input, output, cacheRead, cacheWrite, total}）；input/output 同理。
 * 这里统一折算成数字，避免后面 .toFixed() 报错。
 */
function pickNumber(value, field) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object") {
    const inner = value[field] ?? value.total ?? 0;
    return typeof inner === "number" ? inner : 0;
  }
  return 0;
}

function runOnce(model) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(
      "pi",
      ["--mode", "json", "--no-session", "--no-approve", "--model", model, TASK],
      { stdio: ["ignore", "pipe", "inherit"] },
    );

    let buffer = "";
    const toolCalls = [];
    const usage = { input: 0, output: 0, cost: 0 };
    let finalText = "";
    let errored = false;

    function consume(line) {
      if (!line) return;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event.type === "tool_execution_start") {
        toolCalls.push(event.toolName ?? "?");
      }
      if (event.type === "tool_execution_end" && event.isError) {
        errored = true;
      }
      if (event.type === "message_end" && event.message?.role === "assistant") {
        finalText = (event.message.content ?? [])
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("");
      }
      // usage 可能挂在不同事件上，见到就累计
      const u = event.usage ?? event.message?.usage;
      if (u) {
        usage.input += pickNumber(u.input ?? u.inputTokens, "input");
        usage.output += pickNumber(u.output ?? u.outputTokens, "output");
        usage.cost += pickNumber(u.cost, "total");
      }
    }

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        consume(buffer.slice(0, newline).replace(/\r$/, ""));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    });

    child.once("close", (code) => {
      resolve({
        model,
        exitCode: code ?? 1,
        seconds: ((Date.now() - started) / 1000).toFixed(1),
        toolCalls,
        errored,
        usage,
        finalText,
      });
    });
  });
}

console.log(`同一个任务：${TASK}\n`);
const [a, b] = await Promise.all([runOnce(firstModel), runOnce(secondModel)]);

for (const r of [a, b]) {
  console.log(`==== ${r.model} ====`);
  console.log(`  退出码：${r.exitCode}   耗时：${r.seconds}s`);
  console.log(`  工具调用：${r.toolCalls.length ? r.toolCalls.join(" → ") : "（没调工具）"}`);
  console.log(`  工具报错：${r.errored ? "有" : "无"}`);
  console.log(`  Token：入 ${r.usage.input} / 出 ${r.usage.output}   费用：$${r.usage.cost.toFixed(4)}`);
  console.log(`  回答（前 300 字）：\n${r.finalText.slice(0, 300) || "（空）"}\n`);
}

console.log("人工打分清单（两边都过一遍）：");
console.log("  [ ] 工具调用是否正确（该读的读了，不该碰的没碰）");
console.log("  [ ] 失败后能否自己恢复（报错不是直接摆烂）");
console.log("  [ ] 耗时 / Token / 费用是否在预算内");
console.log("  [ ] 有没有读到不该读的文件（.env、凭据、主目录）");
