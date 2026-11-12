/**
 * 包里的扩展：一个只读的 Git 状态命令。
 * 以包的形式分发时，Pi 会按 package.json 的 pi.extensions 自动发现本文件。
 *
 * 本地试跑（不发布）：pi install ./s09_pi_package
 * 一次性试跑（不写入设置）：pi -e ./s09_pi_package/extensions/repo-check.ts
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const execFileAsync = promisify(execFile);

export default function repoCheck(pi: ExtensionAPI): void {
  pi.registerCommand("repo-check", {
    description: "查看当前仓库的 Git 分支和工作树状态",
    handler: async (_args, ctx) => {
      try {
        const { stdout } = await execFileAsync(
          "git",
          ["status", "--short", "--branch"],
          { cwd: ctx.cwd, maxBuffer: 64 * 1024 },
        );
        ctx.ui.notify(stdout.trim() || "工作树干净", "info");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`Git 状态读取失败：${message}`, "warning");
      }
    },
  });
}
