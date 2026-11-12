import { pathToFileURL } from "node:url";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { assistant, call, fixtureAgent, result, roles, text, tool } from "./theory-lab/fake-model.mjs";

export async function runTrace() {
  const documents = {
    "README.md": "检查配置请使用 package.json 中的 check 脚本。",
    "package.json": JSON.stringify({ scripts: { check: "node check.mjs" } }),
  };
  const read = tool("read_fixture", async (_id, { path }) => result(documents[path]), {
    parameters: Type.Object({ path: Type.Union([Type.Literal("README.md"), Type.Literal("package.json")]) }),
  });
  // 固定检查结果，不启动 shell，不检查读者自己的仓库。
  const check = tool("check_fixture", async (_id, { script }) => result(`模拟检查 ${script}：通过`), {
    parameters: Type.Object({ script: Type.Literal("check") }),
  });
  const setup = fixtureAgent([
    assistant([call("read-1", "read_fixture", { path: "README.md" }),
      call("read-2", "read_fixture", { path: "package.json" })], "toolUse"),
    assistant([call("check-1", "check_fixture", { script: "check" })], "toolUse"),
    assistant([text("配置声明了 check 脚本；模拟检查通过。真实检查需要另行执行。")]),
  ], [read, check]);
  const session = SessionManager.inMemory();
  // 教学持久化接线：保存初始系统消息及正式 message_end。
  // 这不是完整 AgentSession，也不会测试磁盘 JSONL 写入。
  session.appendMessage(setup.agent.state.messages[0]);
  setup.agent.subscribe((event) => {
    if (event.type === "message_end") session.appendMessage(event.message);
  });
  await setup.agent.prompt("读两份说明，找出检查入口，再验证配置。");
  return { ...setup, session };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { requests, events, session } = await runTrace();
  for (const [index, request] of requests.entries()) {
    console.log(`请求 ${index + 1}：${roles(request.messages)}`);
  }
  for (const event of events) {
    if (event.type === "tool_execution_end") console.log(`工具完成：${event.toolCallId}`);
    if (event.type === "message_end") console.log(`正式消息：${roles([event.message])}`);
  }
  const ids = new Map(session.getEntries().map((entry, i) => [entry.id, `E${i + 1}`]));
  console.log("会话条目（E 编号仅供阅读，实际 id 随机生成）：");
  for (const entry of session.getEntries()) {
    console.log(`${ids.get(entry.id)} parent=${ids.get(entry.parentId) ?? "null"} ${roles([entry.message])}`);
  }
  console.log(`重建上下文：${roles(session.buildSessionContext().messages)}`);
}
