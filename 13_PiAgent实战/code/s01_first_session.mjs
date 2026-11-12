/**
 * s01 —— 对应 13.1《安装与首次会话》
 *
 * 干什么：把"装好了没"变成一段可重复跑的检查，顺便完成第一条只读任务。
 * 怎么跑：
 *   node s01_first_session.mjs              # 完整检查 + 跑一条只读任务
 *   node s01_first_session.mjs --dry-run    # 只打印要执行的命令，不真的跑
 *
 * 它只做三件事：看版本、看凭据在不在、跑一条"只读小任务"。
 * 不修改任何文件——第一次让 Pi 干活，就该这么克制。
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadEnv, describeEnv, demoModelCliArgs, demoThinkingLevel } from "./env.mjs";

// 先把 .env 里的真实模型配置注入环境（没有 .env 也照常跑，用默认模型）
const envInfo = loadEnv();

const dryRun = process.argv.includes("--dry-run");
const NODE_MIN = "22.19.0";

function say(line) {
  console.log(line);
}

function run(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: "utf8" });
  return {
    ok: result.status === 0,
    out: (result.stdout || "").trim(),
    err: (result.stderr || "").trim(),
  };
}

function versionAtLeast(actual, wanted) {
  const a = actual.replace(/^v/, "").split(".").map(Number);
  const w = wanted.split(".").map(Number);
  for (let i = 0; i < w.length; i += 1) {
    if ((a[i] ?? 0) > w[i]) return true;
    if ((a[i] ?? 0) < w[i]) return false;
  }
  return true;
}

say("== 1. 检查 Node 版本（Pi 要求 >= " + NODE_MIN + "）==");
const nodeVersion = process.versions.node;
if (versionAtLeast(nodeVersion, NODE_MIN)) {
  say(`  ✓ node ${nodeVersion}`);
} else {
  say(`  ✗ node ${nodeVersion} 太旧，先升级 Node 再装 Pi`);
  process.exitCode = 1;
}

say("== 2. 检查 Pi 是否装好 ==");
const piVersion = run("pi", ["--version"]);
if (piVersion.ok) {
  say(`  ✓ ${piVersion.out}`);
} else {
  say("  ✗ 没找到 pi 命令。装法：npm install -g --ignore-scripts @earendil-works/pi-coding-agent");
  say("    （或 curl -fsSL https://pi.dev/install.sh | sh）");
  process.exit(1);
}

say("== 3. 检查凭据线索（只看在不在，不打印内容）==");
say("  " + describeEnv(envInfo).replace(/\n/g, "\n  "));
const authFile = join(homedir(), ".pi", "agent", "auth.json");
say(`  ${existsSync(authFile) ? "✓" : "○"} ${authFile} ${existsSync(authFile) ? "已存在" : "还没生成（进 TUI 跑 /login 即可）"}`);
const keyVars = [
  "MINIMAX_CN_API_KEY",
  "MINIMAX_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "DEEPSEEK_API_KEY",
];
const setVars = keyVars.filter((name) => Boolean(process.env[name]));
say(`  ${setVars.length ? "✓" : "○"} 环境变量：${setVars.length ? setVars.join("、") + " 已设置" : "一个都没设（没关系，/login 登录也行）"}`);

say("== 4. 第一条任务：小、可核对、先只读 ==");
const firstTask = [
  "pi",
  [
    "-p",
    "请先读取 README.md 和 package.json，用三句话说明这个仓库是干什么的。不要修改任何文件。",
    "--no-session",
    "--no-approve",
    "--tools",
    "read,grep,find,ls",
    ...demoModelCliArgs(), // .env 配了 PI_DEMO_MODEL 就用它，没配用默认
  ],
];
if (demoThinkingLevel()) firstTask[1].push("--thinking", demoThinkingLevel());
say(`  即将执行：${firstTask[0]} ${firstTask[1].join(" ")}`);
if (dryRun) {
  say("  （--dry-run 模式，跳过执行）");
} else {
  const task = run(firstTask[0], firstTask[1]);
  say("  ---- Pi 的回答 ----");
  say(task.out || task.err || "（没有输出）");
  say("  ------------------");
  say("  提示：对照回答和真实文件，确认它确实读了文件再往下走。");
}

say("== 完成。下一步：在 TUI 里试交互式任务 ==");
say("  pi                 # 启动后输入：请先读取 README.md，告诉我怎么跑检查；不要改文件");
say("  pi --mode json \"列出当前目录的 Markdown 文件\" > events.jsonl   # 留一份事件记录");
