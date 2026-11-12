/**
 * s04 —— 对应 13.4《会话与上下文压缩》
 *
 * 干什么：接管一次"手动压缩"，输出自己定制的结构化摘要；
 *        自动压缩（阈值触发）仍然交给 Pi 内建逻辑，不瞎捣乱。
 * 怎么跑：
 *   pi --no-extensions --extension ./s04_compaction_hook.ts
 *   聊长一点，然后输入：/compact 只保留测试失败原因、已改文件和下一步计划
 *
 * 事件合同按 Pi 1.5 类型定义核对过：
 *   session_before_compact 的入参有 preparation / reason / willRetry，
 *   其中 reason 只有三种："manual"（/compact）、"threshold"（快撞上限）、
 *   "overflow"（已经撑爆后的恢复）。返回的 compaction 结构是
 *   { summary, firstKeptEntryId, tokensBefore, details? }。
 *
 * 三个别踩的坑：
 *   - firstKeptEntryId 必须原样保留，否则摘要接不上后续消息；
 *   - 只接管 manual、且 willRetry 为 false 的场景，其余交还内建；
 *   - 摘要保持固定骨架（Goal / Progress / Next Steps…），模型才好续上。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function compactionHook(pi: ExtensionAPI): void {
  pi.on("session_before_compact", async (event) => {
    const { preparation, reason, willRetry } = event;

    // 只在"手动 /compact 且不需要重试被中断回合"时接管；
    // 阈值触发和 overflow 恢复走内建摘要，行为更稳。
    if (reason === "manual" && !willRetry) {
      return {
        compaction: {
          // 骨架沿用官方格式，模型一看就知道怎么续
          summary: [
            "## Goal",
            "完成当前用户指定的收尾任务",
            "## Constraints & Preferences",
            "- 保留测试契约、修改文件和未完成任务",
            "## Progress",
            "### Done",
            "- （由本次对话的实际改动填充）",
            "### In Progress",
            "- （未完事项）",
            "## Key Decisions",
            "- （只记最终决定，不记来回拉扯）",
            "## Next Steps",
            "- （按顺序列下一步）",
            "## Critical Context",
            "（失败原因、外部接口约束等丢不掉的信息）",
          ].join("\n"),
          // 这个 ID 不能动：它决定"摘要之后从哪条消息开始保留"
          firstKeptEntryId: preparation.firstKeptEntryId,
          tokensBefore: preparation.tokensBefore,
          // 文件操作清单跟着 details 走，跨多次压缩会累积
          details: preparation.fileOps,
        },
      };
    }
  });
}

/**
 * 配套的 .pi/settings.json（压缩参数默认值，改完 /reload 生效）：
 *
 * {
 *   "compaction": {
 *     "enabled": true,
 *     "reserveTokens": 16384,
 *     "keepRecentTokens": 20000
 *   }
 * }
 *
 * 触发公式：contextTokens > contextWindow - reserveTokens
 * 调参直觉：老撞上限就调大 keepRecentTokens（保留更多原文）；
 *          摘要老丢背景就调大 reserveTokens（让压缩早点发生）。
 */
