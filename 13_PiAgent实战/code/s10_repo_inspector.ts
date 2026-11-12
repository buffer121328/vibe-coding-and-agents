/**
 * s10 —— 对应 13.10《综合实战：做一个仓库巡检助手》
 *
 * 运行：
 *   pi --no-extensions --extension ./s10_repo_inspector.ts
 *
 * 能力：
 *   - repo_stats：模型可调用的只读统计工具
 *   - /repo-check：人类触发的 Git 状态检查
 *   - tool_call：危险 Bash 命令的最小门禁
 */

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const execFileAsync = promisify(execFile);
const MAX_FILES = 2_000;
const SKIP_DIRS = new Set([".git", ".pi", "node_modules", ".venv", "dist", "build"]);

type RepoStats = {
  root: string;
  files: number;
  bytes: number;
  truncated: boolean;
  byExtension: Record<string, number>;
};

function resolveInside(cwd: string, input: string): string {
  if (isAbsolute(input)) {
    throw new Error("path must be relative to the project root");
  }

  const root = resolve(cwd);
  const candidate = resolve(root, input || ".");
  const rel = relative(root, candidate);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("path must stay inside the project");
  }
  return candidate;
}

async function collectStats(root: string): Promise<RepoStats> {
  const byExtension: Record<string, number> = {};
  let files = 0;
  let bytes = 0;
  let truncated = false;

  async function walk(dir: string): Promise<void> {
    if (truncated) return;

    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (truncated) return;
      if (entry.name.startsWith(".") && entry.name !== ".env.example") continue;
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;

      const target = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(target);
        continue;
      }
      if (!entry.isFile()) continue;

      files += 1;
      if (files > MAX_FILES) {
        truncated = true;
        return;
      }

      const stat = await fs.stat(target);
      bytes += stat.size;
      const extension = extname(entry.name).toLowerCase() || "[no extension]";
      byExtension[extension] = (byExtension[extension] ?? 0) + 1;
    }
  }

  await walk(root);
  return { root, files: Math.min(files, MAX_FILES), bytes, truncated, byExtension };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
}

function formatStats(stats: RepoStats): string {
  const extensions = Object.entries(stats.byExtension)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, count]) => `- ${name}: ${count}`)
    .join("\n");

  return [
    `目录：${stats.root}`,
    `文件：${stats.files}${stats.truncated ? "（已达到上限，结果被截断）" : ""}`,
    `大小：${formatBytes(stats.bytes)}`,
    "文件类型：",
    extensions || "- 没有找到文件",
  ].join("\n");
}

async function gitStatus(cwd: string): Promise<string> {
  try {
    const result = await execFileAsync("git", ["status", "--short", "--branch"], {
      cwd,
      maxBuffer: 64 * 1024,
    });
    return result.stdout.trim() || "工作树干净";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `Git 状态读取失败：${message}`;
  }
}

function registerRepoStats(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "repo_stats",
    label: "Repository Stats",
    description: "统计项目内文件数量、扩展名和总大小，不修改文件。",
    promptSnippet: "快速了解项目规模和文件类型",
    promptGuidelines: ["只传入项目内的相对路径；工具不会读取符号链接。"],
    parameters: Type.Object({
      path: Type.Optional(
        Type.String({ description: "项目内目录，默认是当前项目根目录" }),
      ),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("巡检已取消");
      const root = resolveInside(ctx.cwd, params.path ?? ".");
      const stats = await collectStats(root);
      return {
        content: [{ type: "text", text: formatStats(stats) }],
        details: stats,
      };
    },
  });
}

function registerRepoCommand(pi: ExtensionAPI): void {
  pi.registerCommand("repo-check", {
    description: "查看当前仓库的 Git 分支和工作树状态",
    handler: async (_args, ctx) => {
      const status = await gitStatus(ctx.cwd);
      ctx.ui.notify(status, "info");
    },
  });
}

function registerSafetyGate(pi: ExtensionAPI): void {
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

export default function repoInspector(pi: ExtensionAPI): void {
  registerRepoStats(pi);
  registerRepoCommand(pi);
  registerSafetyGate(pi);

  pi.on("session_start", async (_event, ctx: ExtensionContext) => {
    if (ctx.hasUI) {
      ctx.ui.notify("repo_stats 与 /repo-check 已加载", "info");
    }
  });
}
