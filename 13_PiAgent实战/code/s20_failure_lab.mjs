import { pathToFileURL } from "node:url";
import { retryAssistantCall } from "@earendil-works/pi-ai";
import { assistant, call, fixtureAgent, text, tool } from "./theory-lab/fake-model.mjs";

export async function runRetryScenario(errorMessage, maxRetries = 2, eventuallySucceeds = false) {
  let attempts = 0;
  const delays = [];
  const final = await retryAssistantCall(async () => {
    attempts++;
    return eventuallySucceeds && attempts === 3 ? assistant([text("恢复成功")])
      : assistant([], "error", errorMessage);
  }, { enabled: true, maxRetries, baseDelayMs: 0, maxAgentDelayMs: 0 }, undefined,
  { onRetryScheduled: (_attempt, _max, delay) => { delays.push(delay); } });
  return { attempts, delays, stopReason: final.stopReason };
}

export async function runToolFailure() {
  let executions = 0;
  const broken = tool("broken", async () => { executions++; throw new Error("教学文件不存在"); });
  const setup = fixtureAgent([
    assistant([call("bad-1", "broken")], "toolUse"),
    assistant([text("已收到工具错误；应检查文件位置。")]),
  ], [broken]);
  await setup.agent.prompt("尝试读取教学文件。");
  const toolResult = setup.agent.state.messages.find((message) => message.role === "toolResult");
  return { executions, requests: setup.requests.length, isError: toolResult.isError };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("瞬时错误后恢复：", await runRetryScenario("503 Service unavailable", 2, true));
  console.log("持续瞬时错误：", await runRetryScenario("503 Service unavailable"));
  console.log("额度用完：", await runRetryScenario("429 insufficient_quota"));
  console.log("工具失败：", await runToolFailure());
  console.log("重试间隔设为 0 仅用于实验；生产环境需要等待和总预算。");
}
