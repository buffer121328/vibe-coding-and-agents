/**
 * s03 —— 对应 13.3《工具与安全边界》
 *
 * 干什么：一份文件演示两件事——
 *   1. 自定义工具的"五个合同"（名字、描述、参数 schema、执行、结果形状）；
 *   2. tool_call 事件门禁：危险 Bash 命令先问人，没 UI 就直接拒绝。
 *
 * 怎么跑：
 *   pi --no-extensions --extension ./s03_tool_and_gate.ts
 *   然后在 TUI 里试：
 *     统计 README.md 的词数                      （触发 word_count 工具）
 *     把 README.md 里的 "Pi" 全换成 "PI"        （触发 replace_text + withFileMutationQueue）
 *     执行 rm -rf /tmp/demo                     （应该被门禁拦下）
 *
 * 三个合同要点，都用注释标在代码里：
 *   - 参数描述不是装饰：模型先读 description 再决定调不调；
 *   - 失败要 throw：返回一段"错误：……"文字会被当成成功，模型会接着错下去；
 *   - 写文件必须排队：withFileMutationQueue 把"读→改→写"捆成一个原子操作。
 */

import { promises as fs } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { Type } from "typebox";
import { StringEnum } from "@earendil-works/pi-ai";
import {
  withFileMutationQueue,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";

/** 只允许访问项目目录内：绝对路径和 .. 逃逸一律拒收 */
function resolveInside(cwd: string, input: string): string {
  if (isAbsolute(input)) {
    throw new Error("只接受项目内的相对路径，不要传绝对路径");
  }
  const root = resolve(cwd);
  const candidate = resolve(root, input || ".");
  const rel = relative(root, candidate);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("路径跑出项目边界了");
  }
  return candidate;
}

export default function toolAndGate(pi: ExtensionAPI): void {
  // ---------- 1. 只读工具：五个合同 ----------
  pi.registerTool({
    name: "word_count",
    label: "Word Count",
    description: "统计一个 UTF-8 文本文件的词数。只读，不修改文件。",
    parameters: Type.Object({
      path: Type.String({
        // 参数描述是给模型看的"使用说明书"，越具体越不容易被调错
        description: "项目内的文本文件相对路径，例如 docs/README.md；不要传绝对路径",
      }),
      // 跨 Provider 的字符串枚举用 StringEnum：Google 等端点不认
      // Type.Union([Type.Literal(...)]) 的写法，StringEnum 兼容性最好
      mode: StringEnum(["fast", "accurate"] as const, {
        description: "统计方式：fast 只数空格分词，accurate 再清洗标点",
      }),
    }),
    async execute(_toolCallId, params, signal) {
      if (signal?.aborted) throw new Error("用户取消了");
      const target = resolveInside(process.cwd(), params.path);
      const text = await fs.readFile(target, "utf8");
      const words =
        params.mode === "accurate"
          ? text.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean)
          : text.trim().split(/\s+/).filter(Boolean);
      return {
        // content 会给模型看：保持短，别把全文塞回去
        content: [{ type: "text", text: `词数：${words.length}` }],
        // details 给扩展和 UI 留机器可读的数据，不进模型上下文
        details: { path: params.path, words: words.length, mode: params.mode },
      };
    },
  });

  // ---------- 2. 写文件工具：必须排队 ----------
  pi.registerTool({
    name: "replace_text",
    label: "Replace Text",
    description: "把项目内某个文件里的旧文本替换成新文本。会修改文件。",
    parameters: Type.Object({
      path: Type.String({ description: "项目内文件的相对路径" }),
      before: Type.String({ description: "要被替换掉的原文" }),
      after: Type.String({ description: "替换后的新文本" }),
    }),
    async execute(_toolCallId, params) {
      const target = resolveInside(process.cwd(), params.path);
      // 读→改→写捆成一个排队操作，避免同一轮里和内置 edit 互相覆盖
      const result = await withFileMutationQueue(target, async () => {
        const oldText = await fs.readFile(target, "utf8");
        const newText = oldText.split(params.before).join(params.after);
        if (newText !== oldText) {
          await fs.writeFile(target, newText, "utf8");
        }
        return { changed: oldText !== newText };
      });
      if (!result.changed) {
        // 失败就抛错：模型才会知道这次没改成，而不是继续往下走
        throw new Error(`没找到要替换的文本：${params.before}`);
      }
      return {
        content: [{ type: "text", text: `已替换：${params.path}` }],
        details: { path: params.path, ...result },
      };
    },
  });

  // ---------- 3. tool_call 门禁：危险命令先问人 ----------
  const dangerous = [
    /\brm\s+(-rf?|--recursive)/i,
    /\bsudo\b/i,
    /\b(chmod|chown)\b.*777/i,
    /\bgit\s+reset\s+--hard\b/i,
  ];

  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "bash") return;
    const command = String(event.input.command ?? "");
    if (!dangerous.some((pattern) => pattern.test(command))) return;

    // 没有 UI（--mode json / rpc / print）时宁可拒绝：
    // "没人点允许"不等于"允许"
    if (!ctx.hasUI) {
      return { block: true, reason: "非交互模式默认阻止危险命令" };
    }

    const choice = await ctx.ui.select(
      `危险命令：\n\n${command}\n\n是否继续？`,
      ["允许", "阻止"],
    );
    if (choice !== "允许") return { block: true, reason: "用户拒绝危险命令" };
  });
}
