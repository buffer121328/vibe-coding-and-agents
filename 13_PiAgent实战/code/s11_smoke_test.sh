#!/usr/bin/env bash
# s11 —— 对应 13.11《版本差异与排障》
#
# 干什么：升级 Pi / 扩展 / 模型之后的最小回归。跑完这几步，
#        至少能确认"装好了、模型能用、工具链通、事件流还能解析"。
# 怎么跑：
#   bash s11_smoke_test.sh
#
# 注意 jq 的坑（原书稿就栽在这）：JSONL 是一行一个 JSON，
# jq 逐行处理时 map() 根本没法用，必须加 -s 把所有行先攒成一个数组。

set -euo pipefail

# 加载 .env（真实模型配置；没有也照常跑，用 Pi 自己的默认模型）
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
  echo "已加载 .env"
fi

echo "== 1. 版本基线 =="
pi --version
node --version

echo "== 2. 只读冒烟任务（--mode json 事件流）=="
SMOKE_FILE="${TMPDIR:-/tmp}/pi-smoke.jsonl"
pi --mode json --no-session --no-approve \
  --tools read,grep,find,ls \
  ${PI_DEMO_MODEL:+--model "$PI_DEMO_MODEL"} \
  "只读列出 README.md 和 package.json" \
  > "$SMOKE_FILE"
echo "事件已写入：$SMOKE_FILE"

echo "== 3. 校验事件流（这里必须用 jq -s）=="
jq -s -e 'map(select(.type == "agent_settled" or .type == "agent_end")) | length >= 1' \
  "$SMOKE_FILE" > /dev/null \
  && echo "✓ 事件流里有 agent_end / agent_settled" \
  || { echo "✗ 事件流不对劲，检查输出：head -5 $SMOKE_FILE"; exit 1; }

echo "== 4. 工具事件能解析 =="
jq -s -r '[.[] | select(.type == "tool_execution_start")] | length' "$SMOKE_FILE" \
  | xargs -I{} echo "  本次工具调用次数：{}"

echo "== 5. 扩展门禁还能加载（不进交互）=="
pi --no-extensions --extension ./s03_tool_and_gate.ts \
  --mode json --no-session --no-approve \
  "只读说一句：门禁加载成功" > /dev/null \
  && echo "✓ s03 扩展加载正常" \
  || echo "✗ s03 扩展加载失败"

echo "== 完成。再人工确认几项 =="
echo "  [ ] 无效 --mode 会明确失败"
echo "  [ ] /resume、/tree、/compact 不丢会话"
echo "  [ ] Provider、模型和费用显示符合预期"
