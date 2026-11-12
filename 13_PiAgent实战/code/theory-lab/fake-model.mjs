// 教学替身：只替换模型输出，Agent、调度与消息合同仍使用官方 Pi 1.5.0。
import { Agent } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { Type } from "typebox";

export const model = {
  id: "tutorial-fixture", name: "教学替身（无网络）",
  api: "openai-responses", provider: "openai",
  baseUrl: "https://example.invalid", reasoning: false, input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 8192, maxTokens: 2048,
};

export function assistant(content, stopReason = "stop", errorMessage) {
  return {
    role: "assistant", content, stopReason, api: model.api,
    provider: model.provider, model: model.id, timestamp: Date.now(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    ...(errorMessage ? { errorMessage } : {}),
  };
}

export const text = (value) => ({ type: "text", text: value });
export const call = (id, name, args = {}) => ({ type: "toolCall", id, name, arguments: args });
export const user = (value) => ({ role: "user", content: value, timestamp: Date.now() });
export const result = (value, details = {}) => ({ content: [text(value)], details });

// 每次请求取一份预先写好的回复。请求被复制，避免后续消息追加改变观察记录。
export function scriptedStream(steps, requests = []) {
  let index = 0;
  return (_model, context, options) => {
    requests.push(structuredClone(context));
    const stream = createAssistantMessageEventStream();
    const step = steps[index++];
    queueMicrotask(() => {
      const final = options?.signal?.aborted
        ? assistant([], "aborted", "实验已取消")
        : structuredClone(step ?? assistant([], "error", "教学脚本回复已用完"));
      if (["error", "aborted"].includes(final.stopReason)) {
        stream.push({ type: "error", reason: final.stopReason, error: final });
        stream.end();
        return;
      }
      const partial = { ...final, content: [], stopReason: "pending" };
      const snapshot = () => structuredClone(partial);
      stream.push({ type: "start", partial: snapshot() });
      for (const [contentIndex, block] of final.content.entries()) {
        if (block.type === "text") {
          partial.content.push({ type: "text", text: "" });
          stream.push({ type: "text_start", contentIndex, partial: snapshot() });
          const middle = Math.ceil(block.text.length / 2);
          for (const delta of [block.text.slice(0, middle), block.text.slice(middle)]) {
            partial.content[contentIndex].text += delta;
            stream.push({ type: "text_delta", contentIndex, delta, partial: snapshot() });
          }
          stream.push({ type: "text_end", contentIndex, content: block.text, partial: snapshot() });
        } else if (block.type === "toolCall") {
          partial.content.push({ ...block, arguments: {} });
          stream.push({ type: "toolcall_start", contentIndex, partial: snapshot() });
          partial.content[contentIndex] = structuredClone(block);
          stream.push({ type: "toolcall_delta", contentIndex,
            delta: JSON.stringify(block.arguments), partial: snapshot() });
          stream.push({ type: "toolcall_end", contentIndex, toolCall: block, partial: snapshot() });
        } else {
          throw new Error("替身只实现本实验需要的 text 和 toolCall");
        }
      }
      stream.push({ type: "done", reason: final.stopReason, message: final });
      stream.end();
    });
    return stream;
  };
}

export function tool(name, execute, options = {}) {
  return { name, label: name, description: `教学工具 ${name}`,
    parameters: Type.Object({}), execute, ...options };
}

export function fixtureAgent(steps, tools = [], options = {}) {
  const requests = [];
  const events = [];
  const agent = new Agent({
    initialState: { model, systemPrompt: "只依据工具证据回答。", tools },
    streamFn: scriptedStream(steps, requests), ...options,
  });
  agent.subscribe((event) => events.push(structuredClone(event)));
  return { agent, requests, events };
}

export const roles = (messages) => messages.map((m) =>
  m.role === "toolResult" ? `toolResult(${m.toolCallId})` : m.role).join(" → ");

// 用显式握手安排并发，不依赖机器快慢和 setTimeout 的竞争。
export function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
