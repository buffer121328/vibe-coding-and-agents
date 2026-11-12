import test from "node:test";
import assert from "node:assert/strict";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { retryAssistantCall, retryDelayMs } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { assistant, call, deferred, fixtureAgent, result, text, tool, user } from "./theory-lab/fake-model.mjs";
import { runTrace } from "./s18_task_trace.mjs";
import { runContextLab } from "./s19_context_lab.mjs";
import { runRetryScenario, runToolFailure } from "./s20_failure_lab.mjs";

test("三次请求使用逐步增长的证据；调用和结果按 id 配对", async () => {
  const { requests, session } = await runTrace();
  assert.deepEqual(requests.map((request) => request.messages.length), [2, 5, 7]);
  const messages = session.buildSessionContext().messages;
  const calls = messages.filter((m) => m.role === "assistant").flatMap((m) => m.content.filter((c) => c.type === "toolCall"));
  const results = messages.filter((m) => m.role === "toolResult");
  assert.deepEqual(results.map((r) => r.toolCallId), calls.map((c) => c.id));
  assert.equal(messages.length, 8);
});

test("并发工具完成顺序可不同；正式结果保持调用顺序", { timeout: 3000 }, async () => {
  const fastDone = deferred();
  const slow = tool("slow", async () => { await fastDone.promise; return result("慢工具"); });
  const fast = tool("fast", async () => result("快工具"));
  const { agent, events } = fixtureAgent([
    assistant([call("slow-1", "slow"), call("fast-1", "fast")], "toolUse"), assistant([text("完成")]),
  ], [slow, fast]);
  agent.subscribe((event) => {
    if (event.type === "tool_execution_end" && event.toolCallId === "fast-1") fastDone.resolve();
  });
  await agent.prompt("并发读取。");
  assert.deepEqual(events.filter((e) => e.type === "tool_execution_end").map((e) => e.toolCallId), ["fast-1", "slow-1"]);
  assert.deepEqual(agent.state.messages.filter((m) => m.role === "toolResult").map((m) => m.toolCallId), ["slow-1", "fast-1"]);
});

test("批次中一个 sequential 工具使整个批次串行", async () => {
  const order = [];
  const first = tool("first", async () => { order.push("first-start"); await Promise.resolve(); order.push("first-end"); return result("1"); });
  const second = tool("second", async () => { order.push("second-start"); return result("2"); }, { executionMode: "sequential" });
  const { agent } = fixtureAgent([
    assistant([call("1", "first"), call("2", "second")], "toolUse"), assistant([text("完成")]),
  ], [first, second]);
  await agent.prompt("执行两项。");
  assert.deepEqual(order, ["first-start", "first-end", "second-start"]);
});

test("未知工具和非法参数都产生错误结果，不执行工具", async () => {
  let executions = 0;
  const counted = tool("counted", async () => { executions++; return result("执行"); }, {
    parameters: Type.Object({ n: Type.Number() }),
  });
  const { agent } = fixtureAgent([
    assistant([call("unknown", "missing"), call("invalid", "counted", { n: "不是数字" })], "toolUse"),
    assistant([text("修正请求")]),
  ], [counted]);
  await agent.prompt("检查参数。");
  assert.equal(executions, 0);
  assert.deepEqual(agent.state.messages.filter((m) => m.role === "toolResult").map((m) => m.isError), [true, true]);
});

test("beforeToolCall 阻断后仍有配对错误结果", async () => {
  let executions = 0;
  const { agent } = fixtureAgent([
    assistant([call("blocked", "write")], "toolUse"), assistant([text("操作被拦截")]),
  ], [tool("write", async () => { executions++; return result("写入"); })], {
    beforeToolCall: async () => ({ block: true, reason: "本实验只读" }),
  });
  await agent.prompt("写入。");
  assert.equal(executions, 0);
  const observed = agent.state.messages.find((m) => m.role === "toolResult");
  assert.equal(observed.toolCallId, "blocked");
  assert.equal(observed.isError, true);
});

test("length 回复中的所有工具调用都不执行", async () => {
  let executions = 0;
  const { agent } = fixtureAgent([
    assistant([call("cut-1", "effect"), call("cut-2", "effect")], "length"), assistant([text("输出被截断")]),
  ], [tool("effect", async () => { executions++; return result("执行"); })]);
  await agent.prompt("检查截断。");
  assert.equal(executions, 0);
  assert.equal(agent.state.messages.filter((m) => m.role === "toolResult" && m.isError).length, 2);
});

test("工具异常进入模型上下文，不自动重跑工具", async () => {
  assert.deepEqual(await runToolFailure(), { executions: 1, requests: 2, isError: true });
});

test("abort 通知合作工具；已经发生的副作用仍存在", { timeout: 3000 }, async () => {
  const started = deferred();
  const effects = [];
  const cooperative = tool("cooperative", async (_id, _params, signal) => {
    effects.push("已发生的教学副作用");
    const aborted = new Promise((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener("abort", resolve, { once: true });
    });
    started.resolve();
    await aborted;
    throw new Error("工具收到取消通知");
  });
  const { agent, requests } = fixtureAgent([assistant([call("cancel-1", "cooperative")], "toolUse")], [cooperative]);
  const running = agent.prompt("开始工作。");
  await started.promise;
  agent.abort();
  await running;
  assert.deepEqual(effects, ["已发生的教学副作用"]);
  // 本路径会再进入一次 streamFn；已取消的 signal 让替身返回 aborted。
  assert.equal(requests.length, 2);
  assert.equal(agent.state.messages.at(-1).stopReason, "aborted");
  assert.equal(agent.state.isStreaming, false);
});

test("宿主用 finishTurn 限制两轮；当前轮工具已经执行", async () => {
  let turns = 0;
  let executions = 0;
  const step = assistant([call("repeat", "again")], "toolUse");
  const { agent, requests } = fixtureAgent([step,
    assistant([call("repeat-2", "again")], "toolUse"), step],
  [tool("again", async () => { executions++; return result("继续"); })], {
    finishTurn: () => (++turns >= 2 ? { action: "end" } : undefined),
  });
  await agent.prompt("重复工作。");
  assert.equal(requests.length, 2);
  assert.equal(executions, 2);
});

test("项目约定按层加载；同目录 override 优先；技能目录不含全文", async () => {
  const observed = await runContextLab();
  assert.deepEqual(observed.paths, ["agent/AGENTS.md", "project/AGENTS.md", "project/child/AGENTS.override.md"]);
  assert.equal(observed.catalogHasPath, true);
  assert.equal(observed.catalogHasBody, false);
  assert.equal(observed.hiddenCatalog, "");
});

test("分支只重建活动路径，旧分支仍在日志里", () => {
  const session = SessionManager.inMemory();
  const start = session.appendMessage(user("开始"));
  session.appendMessage(assistant([text("旧答案")]));
  session.branch(start);
  session.appendMessage(assistant([text("新答案")]));
  const visible = JSON.stringify(session.buildSessionContext().messages);
  assert.equal(visible.includes("旧答案"), false);
  assert.equal(visible.includes("新答案"), true);
  assert.equal(JSON.stringify(session.getEntries()).includes("旧答案"), true);
});

test("压缩重建用给定摘要和保留尾部，原条目仍存在", () => {
  const session = SessionManager.inMemory();
  session.appendMessage(user("很早的原文"));
  session.appendMessage(assistant([text("很早的回答")]));
  const kept = session.appendMessage(user("需要保留的最近问题"));
  session.appendMessage(assistant([text("最近回答")]));
  // 摘要手动给定：只验证投影，不测试真实模型的摘要质量或自动切点。
  session.appendCompaction("教学摘要：早先确定了目标", kept, 100);
  const visible = JSON.stringify(session.buildSessionContext().messages);
  assert.equal(visible.includes("很早的原文"), false);
  assert.equal(visible.includes("教学摘要"), true);
  assert.equal(visible.includes("需要保留的最近问题"), true);
  assert.equal(JSON.stringify(session.getEntries()).includes("很早的原文"), true);
});

test("瞬时错误最多初次加两次重试；额度错误立即结束", async () => {
  const transient = await runRetryScenario("503 Service unavailable");
  assert.equal(transient.attempts, 3);
  assert.equal(transient.stopReason, "error");
  assert.equal((await runRetryScenario("503 Service unavailable", 2, true)).stopReason, "stop");
  assert.equal((await runRetryScenario("429 insufficient_quota")).attempts, 1);
});

test("退避时间翻倍并受上限约束", () => {
  const policy = { baseDelayMs: 2000, maxAgentDelayMs: 5000 };
  assert.deepEqual([1, 2, 3, 4].map((attempt) => retryDelayMs(policy, attempt)), [2000, 4000, 5000, 5000]);
});

test("流式 delta 拼成文本；正式 message_end 给出最终消息", async () => {
  const { agent, events } = fixtureAgent([assistant([text("分两段输出")])]);
  await agent.prompt("演示流式文本。");
  const deltas = events.filter((e) => e.type === "message_update")
    .map((e) => e.assistantMessageEvent).filter((e) => e.type === "text_delta");
  assert.equal(deltas.length, 2);
  assert.equal(deltas.map((e) => e.delta).join(""), "分两段输出");
  const final = events.filter((e) => e.type === "message_end" && e.message.role === "assistant").at(-1);
  assert.equal(final.message.content[0].text, "分两段输出");
  assert.equal(final.message.stopReason, "stop");
});

test("退避期间取消后不发起下一次调用", async () => {
  const controller = new AbortController();
  let attempts = 0;
  const final = await retryAssistantCall(async () => {
    attempts++;
    return assistant([], "error", "503 Service unavailable");
  }, { enabled: true, maxRetries: 2, baseDelayMs: 0 }, controller.signal,
  { onRetryScheduled: () => { controller.abort(); } });
  assert.equal(attempts, 1);
  assert.equal(final.stopReason, "aborted");
});
