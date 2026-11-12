/**
 * env.mjs —— 零依赖的 .env 加载器（全章示例共用，不对应具体小节）
 *
 * 为什么不用 dotenv：随书代码不想多装一个依赖，Node 22 自带能力够用。
 * 规则和 dotenv 一致的一条：已经存在的环境变量不覆盖（shell 里的设置优先）。
 *
 * 用法（脚本里第一行就加载，越早越好）：
 *   import { loadEnv, demoModelCliArgs } from "./env.mjs";
 *   loadEnv();
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENV_FILE = join(HERE, ".env");

/** 解析 .env 并注入 process.env（不覆盖已有值）。返回设置情况供提示用。 */
export function loadEnv(file = ENV_FILE) {
  const result = { file, exists: existsSync(file), setKeys: [], emptyKeys: [] };
  if (!result.exists) return result;

  for (const rawLine of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    // 允许 KEY=value 和 KEY="value" 两种写法
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) {
      if (process.env[key] === undefined) process.env[key] = value;
      result.setKeys.push(key);
    } else {
      result.emptyKeys.push(key);
    }
  }
  return result;
}

/** PI_DEMO_MODEL 是否配置了 */
export function hasDemoModel() {
  return Boolean(process.env.PI_DEMO_MODEL?.trim());
}

/** 给 pi CLI 用：配置了模型就返回 ["--model", "provider/id"]，否则空数组 */
export function demoModelCliArgs() {
  const model = process.env.PI_DEMO_MODEL?.trim();
  return model ? ["--model", model] : [];
}

/** 思考等级（可选配置） */
export function demoThinkingLevel() {
  return process.env.PI_DEMO_THINKING?.trim() || undefined;
}

/**
 * 给 SDK 用：把 PI_DEMO_MODEL 字符串解析成 Model 对象。
 * 解析不到就返回 undefined，让 Pi 用默认模型（不硬报错，示例更好跑）。
 */
export function resolveDemoModel(modelRuntime) {
  const spec = process.env.PI_DEMO_MODEL?.trim();
  if (!spec) return undefined;
  const slash = spec.indexOf("/");
  if (slash <= 0) {
    console.warn(`[env] PI_DEMO_MODEL 格式应为 provider/模型ID，当前是：${spec}`);
    return undefined;
  }
  const model = modelRuntime.getModel(spec.slice(0, slash), spec.slice(slash + 1));
  if (!model) {
    console.warn(`[env] 在模型目录里找不到 ${spec}，改用默认模型（用 pi --list-models 查可用目录）`);
  }
  return model;
}

/** 只报告"哪些键填了"，绝不打印值（防止密钥进日志） */
export function describeEnv(info = loadEnv()) {
  if (!info.exists) return `未找到 ${info.file}（复制 .env.example 成 .env 即可配置真实模型）`;
  const lines = [`${info.file}：`];
  if (info.setKeys.length) lines.push(`  已配置：${info.setKeys.join("、")}（值不显示）`);
  if (info.emptyKeys.length) lines.push(`  留空：${info.emptyKeys.join("、")}`);
  return lines.join("\n");
}
