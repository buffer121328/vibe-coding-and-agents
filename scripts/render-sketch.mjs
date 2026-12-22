#!/usr/bin/env node
// render-sketch.mjs —— 将 .mmd 图源渲染为「技术漫画 / 手绘白板风 (Excalidraw Sketch)」SVG
// 特性：
//   - 零浏览器依赖，纯 Node 毫秒级渲染，确定性随机种子保证每次输出 100% 一致
//   - 暖白纸感背景 + 柔和点阵网格 + 双遍钢笔微抖动线条 + 漫画硬阴影 + 马克笔柔彩 + 和纸胶带标题签
//   - 同时支持 flowchart/graph (TD/TB/LR/RL)、subgraph、diamond、cylinder、%% colors:、style、sequenceDiagram
//   - 对「多阶段长链 subgraph」自动把阶段内节点改为横向泳道排布，避免细长面条图
//
// 用法：
//   node scripts/render-sketch.mjs <in.mmd> <out.svg>

import fs from 'node:fs'
import path from 'node:path'

// ==================== 配色体系（暖白纸 + 炭墨 + 马克笔柔彩） ====================
const PAPER_BG = '#FCF9F2'
const DOT_COLOR = '#E2DACB'
const INK = '#2B303A'
const INK_SOFT = '#555E6E'
const INK_LINE = '#475061'
const FONT_STACK = `'LXGW WenKai', 'Klee One', 'SF Compact Rounded', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif`

const MARKER_PALETTE = [
  { fill: '#E3F0FC', stroke: '#2B5B84', shadow: '#C3D9F0', tape: '#D0E4F8', badge: '#2B5B84' }, // blue
  { fill: '#DFF3EC', stroke: '#246A5A', shadow: '#B7E0D1', tape: '#C6E9DC', badge: '#246A5A' }, // teal
  { fill: '#FFF3CE', stroke: '#9C6A0F', shadow: '#F2DC9B', tape: '#FCE9B1', badge: '#9C6A0F' }, // amber
  { fill: '#EFE7FA', stroke: '#5F4294', shadow: '#D8C6F0', tape: '#E4D6F6', badge: '#5F4294' }, // violet
  { fill: '#FDE6E1', stroke: '#A84232', shadow: '#F2C5BB', tape: '#FAD5CC', badge: '#A84232' }, // coral
  { fill: '#EEF1F5', stroke: '#475569', shadow: '#CFD7E2', tape: '#DFE5ED', badge: '#475569' }, // slate
]

// ==================== 确定性随机数 ====================
function hashStr(s) {
  let h = 2166136261 >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function makeRng(seed) {
  let a = (typeof seed === 'string' ? hashStr(seed) : seed) >>> 0
  return () => {
    a |= 0
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const r1 = (n) => Math.round(n * 10) / 10

// ==================== 颜色辅助（把过艳的颜色柔化为马克笔质感） ====================
function parseHex(hex) {
  if (!hex || !hex.startsWith('#')) return null
  const s = hex.slice(1)
  if (s.length === 3) {
    return [parseInt(s[0] + s[0], 16), parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16)]
  }
  if (s.length === 6) {
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
  }
  return null
}

function toHex(rgb) {
  return '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
}

function mixHex(a, b, t) {
  const ca = parseHex(a), cb = parseHex(b)
  if (!ca || !cb) return a
  return toHex([
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t,
  ])
}

function softenStyle(fill, stroke) {
  const softFill = fill ? mixHex(fill, '#FFFDF8', 0.25) : MARKER_PALETTE[0].fill
  const softStroke = stroke ? mixHex(stroke, INK, 0.28) : INK_LINE
  const shadow = mixHex(softStroke, '#FFFFFF', 0.72)
  const tape = mixHex(softFill, softStroke, 0.14)
  return { fill: softFill, stroke: softStroke, shadow, tape, badge: softStroke }
}

// ==================== 文字宽度估算 ====================
function measureText(text, fontSize = 13, bold = false) {
  let w = 0
  for (const ch of [...String(text || '')]) {
    const cp = ch.codePointAt(0)
    if (cp >= 0x1F300) w += fontSize * 1.18 // emoji
    else if (cp >= 0x2600 && cp <= 0x27BF) w += fontSize * 1.1 // 符号 emoji
    else if (cp > 0x2E7F) w += fontSize * 1.03 // 中日韩全角
    else if (/[MW@%]/.test(ch)) w += fontSize * 0.85
    else if (/[A-Z]/.test(ch)) w += fontSize * 0.68
    else if (/[0-9]/.test(ch)) w += fontSize * 0.60
    else if (/[ilI.,:;!'|()\[\]]/.test(ch)) w += fontSize * 0.34
    else if (ch === ' ') w += fontSize * 0.30
    else w += fontSize * 0.56
  }
  return w * (bold ? 1.06 : 1.0)
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// ==================== Excalidraw 风格手绘路径生成器 ====================
function roughSegmentPath(x1, y1, x2, y2, rng, roughness = 1.35) {
  const dx = x2 - x1, dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 1) return `M ${r1(x1)} ${r1(y1)} L ${r1(x2)} ${r1(y2)}`
  const steps = Math.max(1, Math.min(8, Math.round(len / 46)))
  const nx = -dy / len, ny = dx / len
  const amp = Math.min(roughness, len * 0.035)
  let d = `M ${r1(x1 + (rng() - 0.5) * amp * 0.5)} ${r1(y1 + (rng() - 0.5) * amp * 0.5)}`
  for (let i = 0; i < steps; i++) {
    const t1 = (i + 0.5) / steps
    const t2 = (i + 1) / steps
    const off1 = (rng() - 0.5) * 2 * amp
    const off2 = i === steps - 1 ? (rng() - 0.5) * amp * 0.45 : (rng() - 0.5) * amp * 0.85
    const cx = x1 + dx * t1 + nx * off1
    const cy = y1 + dy * t1 + ny * off1
    const ex = x1 + dx * t2 + nx * off2
    const ey = y1 + dy * t2 + ny * off2
    d += ` Q ${r1(cx)} ${r1(cy)} ${r1(ex)} ${r1(ey)}`
  }
  return d
}

function sketchLineSvg(x1, y1, x2, y2, seed, opts = {}) {
  const { stroke = INK_LINE, width = 1.7, dash = '', opacity = 1, roughness = 1.15, double = false } = opts
  const rng = makeRng(seed)
  const d1 = roughSegmentPath(x1, y1, x2, y2, rng, roughness)
  const da = dash ? ` stroke-dasharray="${dash}"` : ''
  let s = `<path d="${d1}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${da} opacity="${opacity}" />`
  if (double) {
    const d2 = roughSegmentPath(x1, y1, x2, y2, rng, roughness * 1.1)
    s += `<path d="${d2}" fill="none" stroke="${stroke}" stroke-width="${r1(width * 0.55)}" stroke-linecap="round" stroke-linejoin="round"${da} opacity="${r1(opacity * 0.35)}" />`
  }
  return s
}

function roundedRectPoints(x, y, w, h, r) {
  const rr = Math.min(r, w / 4, h / 4)
  return [
    { x: x + rr, y }, { x: x + w - rr, y },
    { x: x + w, y: y + rr }, { x: x + w, y: y + h - rr },
    { x: x + w - rr, y: y + h }, { x: x + rr, y: y + h },
    { x, y: y + h - rr }, { x, y: y + rr },
  ]
}

function buildRoundedSketchPath(x, y, w, h, r, rng, roughness = 1.15) {
  const rr = Math.min(r, w / 4, h / 4)
  const j = (s = 1) => (rng() - 0.5) * roughness * s
  const top = `M ${r1(x + rr + j(0.5))} ${r1(y + j(0.6))}`
    + ` Q ${r1(x + w / 2)} ${r1(y + j(1.2))} ${r1(x + w - rr + j(0.5))} ${r1(y + j(0.6))}`
    + ` Q ${r1(x + w + j(0.5))} ${r1(y + j(0.5))} ${r1(x + w + j(0.6))} ${r1(y + rr + j(0.5))}`
  const right = ` Q ${r1(x + w + j(1.1))} ${r1(y + h / 2)} ${r1(x + w + j(0.6))} ${r1(y + h - rr + j(0.5))}`
    + ` Q ${r1(x + w + j(0.5))} ${r1(y + h + j(0.5))} ${r1(x + w - rr + j(0.5))} ${r1(y + h + j(0.6))}`
  const bottom = ` Q ${r1(x + w / 2)} ${r1(y + h + j(1.2))} ${r1(x + rr + j(0.5))} ${r1(y + h + j(0.6))}`
    + ` Q ${r1(x + j(0.5))} ${r1(y + h + j(0.5))} ${r1(x + j(0.6))} ${r1(y + h - rr + j(0.5))}`
  const left = ` Q ${r1(x + j(1.1))} ${r1(y + h / 2)} ${r1(x + j(0.6))} ${r1(y + rr + j(0.5))}`
    + ` Q ${r1(x + j(0.5))} ${r1(y + j(0.5))} ${r1(x + rr + j(0.5))} ${r1(y + j(0.6))} Z`
  return top + right + bottom + left
}

function sketchCardSvg(x, y, w, h, seed, palette, opts = {}) {
  const { r = 10, shadowOffset = 4, strokeWidth = 1.9, dash = '', highlight = true, double = true } = opts
  const rng = makeRng(seed)
  const parts = []
  if (shadowOffset > 0) {
    parts.push(`<rect x="${r1(x + shadowOffset)}" y="${r1(y + shadowOffset)}" width="${r1(w)}" height="${r1(h)}" rx="${r}" ry="${r}" fill="${palette.shadow}" />`)
  }
  const d1 = buildRoundedSketchPath(x, y, w, h, r, rng, dash ? 1.3 : 1.05)
  parts.push(`<path d="${d1}" fill="${palette.fill}" stroke="none" />`)
  if (highlight) {
    // 顶部马克笔微高光（让卡片像手工涂色漫画格一样有质感）
    parts.push(`<rect x="${r1(x + r)}" y="${r1(y + 3)}" width="${r1(Math.max(8, w - r * 2))}" height="3" rx="1.5" fill="#FFFFFF" opacity="0.55" />`)
  }
  const da = dash ? ` stroke-dasharray="${dash}"` : ''
  parts.push(`<path d="${d1}" fill="none" stroke="${palette.stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${da} />`)
  if (double) {
    const d2 = buildRoundedSketchPath(x, y, w, h, r, rng, dash ? 1.6 : 1.35)
    parts.push(`<path d="${d2}" fill="none" stroke="${palette.stroke}" stroke-width="${r1(strokeWidth * 0.45)}" stroke-linecap="round" stroke-linejoin="round"${da} opacity="0.32" />`)
  }
  return parts.join('\n  ')
}

function sketchDiamondSvg(cx, cy, rx, ry, seed, palette) {
  const rng = makeRng(seed)
  const mk = (rough) => {
    const j = () => (rng() - 0.5) * rough
    const top = [cx + j(), cy - ry + j()]
    const right = [cx + rx + j(), cy + j()]
    const bottom = [cx + j(), cy + ry + j()]
    const left = [cx - rx + j(), cy + j()]
    return `M ${r1(top[0])} ${r1(top[1])}`
      + ` Q ${r1((top[0] + right[0]) / 2 + j())} ${r1((top[1] + right[1]) / 2 + j())} ${r1(right[0])} ${r1(right[1])}`
      + ` Q ${r1((right[0] + bottom[0]) / 2 + j())} ${r1((right[1] + bottom[1]) / 2 + j())} ${r1(bottom[0])} ${r1(bottom[1])}`
      + ` Q ${r1((bottom[0] + left[0]) / 2 + j())} ${r1((bottom[1] + left[1]) / 2 + j())} ${r1(left[0])} ${r1(left[1])}`
      + ` Q ${r1((left[0] + top[0]) / 2 + j())} ${r1((left[1] + top[1]) / 2 + j())} ${r1(top[0])} ${r1(top[1])} Z`
  }
  const dShadow = `M ${r1(cx + 3)} ${r1(cy - ry + 3)} L ${r1(cx + rx + 3)} ${r1(cy + 3)} L ${r1(cx + 3)} ${r1(cy + ry + 3)} L ${r1(cx - rx + 3)} ${r1(cy + 3)} Z`
  const d1 = mk(1.5)
  const d2 = mk(1.9)
  return [
    `<path d="${dShadow}" fill="${palette.shadow}" stroke="${palette.shadow}" stroke-width="6" stroke-linejoin="round" />`,
    `<path d="${d1}" fill="${palette.fill}" stroke="${palette.stroke}" stroke-width="1.9" stroke-linejoin="round" />`,
    `<path d="${d2}" fill="none" stroke="${palette.stroke}" stroke-width="0.9" stroke-linejoin="round" opacity="0.32" />`,
  ].join('\n  ')
}

function sketchCylinderSvg(x, y, w, h, seed, palette) {
  const rng = makeRng(seed)
  const ry = Math.min(9, h * 0.22)
  const j = () => (rng() - 0.5) * 1.1
  const body = `M ${r1(x)} ${r1(y + ry)} L ${r1(x)} ${r1(y + h - ry)} A ${r1(w / 2)} ${r1(ry)} 0 0 0 ${r1(x + w)} ${r1(y + h - ry)} L ${r1(x + w)} ${r1(y + ry)} Z`
  const top = `M ${r1(x + j())} ${r1(y + ry + j())} A ${r1(w / 2)} ${r1(ry)} 0 1 0 ${r1(x + w + j())} ${r1(y + ry + j())} A ${r1(w / 2)} ${r1(ry)} 0 1 0 ${r1(x + j())} ${r1(y + ry + j())} Z`
  return [
    `<rect x="${r1(x + 3)}" y="${r1(y + ry / 2 + 3)}" width="${r1(w)}" height="${r1(h - ry)}" rx="10" fill="${palette.shadow}" />`,
    `<path d="${body}" fill="${palette.fill}" stroke="${palette.stroke}" stroke-width="1.9" stroke-linejoin="round" />`,
    `<path d="${top}" fill="${mixHex(palette.fill, '#FFFFFF', 0.35)}" stroke="${palette.stroke}" stroke-width="1.8" stroke-linejoin="round" />`,
  ].join('\n  ')
}

// 平滑圆角折线 + 手绘微弧度
function sketchOrthoPath(pts, seed, cornerR = 12, roughness = 0.85) {
  if (pts.length < 2) return ''
  const rng = makeRng(seed)
  const j = () => (rng() - 0.5) * roughness
  let d = `M ${r1(pts[0][0])} ${r1(pts[0][1])}`
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1]
    const v1x = p1[0] - p0[0], v1y = p1[1] - p0[1]
    const v2x = p2[0] - p1[0], v2y = p2[1] - p1[1]
    const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y)
    const cr = Math.min(cornerR, l1 * 0.42, l2 * 0.42)
    if (l1 < 0.5 || l2 < 0.5) continue
    const ax = p1[0] - (v1x / l1) * cr, ay = p1[1] - (v1y / l1) * cr
    const bx = p1[0] + (v2x / l2) * cr, by = p1[1] + (v2y / l2) * cr
    d += ` Q ${r1((p0[0] + ax) / 2 + j())} ${r1((p0[1] + ay) / 2 + j())} ${r1(ax)} ${r1(ay)}`
    d += ` Q ${r1(p1[0])} ${r1(p1[1])} ${r1(bx)} ${r1(by)}`
  }
  const last = pts[pts.length - 1], prev = pts[pts.length - 2]
  d += ` Q ${r1((prev[0] + last[0]) / 2 + j())} ${r1((prev[1] + last[1]) / 2 + j())} ${r1(last[0])} ${r1(last[1])}`
  return d
}

// 手绘开放 V 形钢笔箭头（根据末段方向绘制）
function sketchArrowHead(fromPt, toPt, color, size = 8.5, sw = 2.0) {
  const dx = toPt[0] - fromPt[0], dy = toPt[1] - fromPt[1]
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len, uy = dy / len
  const px = -uy, py = ux
  const ax = toPt[0] - ux * size + px * (size * 0.58)
  const ay = toPt[1] - uy * size + py * (size * 0.58)
  const bx = toPt[0] - ux * size - px * (size * 0.58)
  const by = toPt[1] - uy * size - py * (size * 0.58)
  return `<path d="M ${r1(ax)} ${r1(ay)} L ${r1(toPt[0])} ${r1(toPt[1])} L ${r1(bx)} ${r1(by)}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" />`
}

// 公共 SVG 头部（点阵纸背景 + 全局字体）
function wrapSvg(W, H, body, title = '') {
  const ww = Math.ceil(W), hh = Math.ceil(H)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ww} ${hh}" width="${ww}" height="${hh}" role="img" aria-label="${esc(title)}">
  <defs>
    <pattern id="paper-dots" width="18" height="18" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1.05" fill="${DOT_COLOR}" />
    </pattern>
  </defs>
  <style>
    text { font-family: ${FONT_STACK}; }
    .sk-title { font-weight: 700; fill: ${INK}; }
    .sk-node { font-weight: 600; fill: ${INK}; }
    .sk-sub { font-weight: 400; fill: ${INK_SOFT}; }
    .sk-edge-lbl { font-weight: 500; fill: ${INK_SOFT}; }
  </style>
  <rect width="${ww}" height="${hh}" fill="${PAPER_BG}" />
  <rect width="${ww}" height="${hh}" fill="url(#paper-dots)" opacity="0.72" />
  <rect x="8" y="8" width="${ww - 16}" height="${hh - 16}" rx="14" fill="none" stroke="${DOT_COLOR}" stroke-width="1.2" opacity="0.85" />
${body}
</svg>
`
}

// ==================== SequenceDiagram 解析与手绘渲染 ====================
function renderSequence(text, outPath) {
  const participants = []
  const pMap = new Map()
  const messages = []
  const notes = []

  const ensureP = (id, label) => {
    if (!pMap.has(id)) {
      const p = { id, label: label || id }
      pMap.set(id, p)
      participants.push(p)
    } else if (label) {
      pMap.get(id).label = label
    }
  }

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('%%') || line.startsWith('sequenceDiagram')) continue
    const pm = /^(?:participant|actor)\s+([\w-]+)(?:\s+as\s+(.+))?$/i.exec(line)
    if (pm) { ensureP(pm[1], (pm[2] || pm[1]).trim()); continue }
    const nm = /^Note\s+(?:over|right of|left of)\s+([^:]+):\s*(.+)$/i.exec(line)
    if (nm) { notes.push({ afterIdx: messages.length, target: nm[1].trim(), text: nm[2].trim() }); continue }
    const mm = /^([\w-]+?)\s*(-->>|->>|-->|->|--x|-x)\s*([\w-]+)\s*:\s*(.*)$/.exec(line)
    if (mm) {
      ensureP(mm[1]); ensureP(mm[3])
      messages.push({
        from: mm[1],
        to: mm[3],
        dashed: mm[2].startsWith('--'),
        text: mm[4].trim(),
      })
    }
  }

  const N = participants.length || 1
  const padX = 48
  const topY = 34
  const headerH = 48
  const msgStartY = topY + headerH + 38
  const msgGap = 52
  const selfGap = 58

  // 估算角色框宽
  const pWidths = participants.map((p) => Math.max(96, Math.ceil(measureText(p.label, 13.5, true) + 34)))
  // 动态拉宽相邻角色间距，确保消息文字不挤爆
  const centers = new Array(N).fill(0)
  centers[0] = padX + pWidths[0] / 2
  const minGap = new Array(Math.max(0, N - 1)).fill(0)
  for (let i = 0; i < N - 1; i++) {
    minGap[i] = (pWidths[i] + pWidths[i + 1]) / 2 + 34
  }
  const idxOf = (id) => participants.findIndex((p) => p.id === id)
  for (const m of messages) {
    const a = idxOf(m.from), b = idxOf(m.to)
    if (a === b || a < 0 || b < 0) continue
    const lo = Math.min(a, b), hi = Math.max(a, b)
    const need = measureText(m.text, 12, false) + 56
    const cur = minGap.slice(lo, hi).reduce((s, v) => s + v, 0)
    if (need > cur) {
      const add = (need - cur) / (hi - lo)
      for (let i = lo; i < hi; i++) minGap[i] += add
    }
  }
  for (let i = 1; i < N; i++) centers[i] = centers[i - 1] + minGap[i - 1]

  // 检查最后一条自调用消息是否需要右侧余量
  let maxRight = centers[N - 1] + pWidths[N - 1] / 2
  for (const m of messages) {
    const a = idxOf(m.from)
    if (m.from === m.to && a >= 0) {
      maxRight = Math.max(maxRight, centers[a] + 34 + measureText(m.text, 12, false) + 46)
    }
  }

  // 把 message 和 note 按出现顺序统一排布纵向 y 坐标，避免便利贴遮挡消息线
  const timeline = []
  for (let i = 0; i <= messages.length; i++) {
    for (const n of notes.filter((x) => x.afterIdx === i)) timeline.push({ kind: 'note', note: n })
    if (i < messages.length) timeline.push({ kind: 'msg', msg: messages[i], idx: i })
  }
  let curY = msgStartY
  const msgY = new Array(messages.length).fill(msgStartY)
  const noteLayout = []
  for (const item of timeline) {
    if (item.kind === 'msg') {
      msgY[item.idx] = curY
      curY += item.msg.from === item.msg.to ? selfGap : msgGap
    } else {
      const lines = item.note.text.split(/\\n|\n/)
      const h = 22 + lines.length * 17
      noteLayout.push({ note: item.note, lines, y: curY - 12, h })
      curY += h + 22
    }
  }
  // 校验 note 是否超出左右边界，必要时整体右移或扩宽画布
  const footerY = curY + 18
  let minLeft = 0
  for (const nl of noteLayout) {
    const ids = nl.note.target.split(',').map((s) => idxOf(s.trim())).filter((i) => i >= 0)
    const cx = ids.length ? ids.reduce((s, i) => s + centers[i], 0) / ids.length : centers[0]
    const tw = Math.max(120, Math.max(...nl.lines.map((l) => measureText(l, 11.8, false))) + 32)
    nl.cx = cx; nl.w = tw
    minLeft = Math.min(minLeft, cx - tw / 2 - padX)
    maxRight = Math.max(maxRight, cx + tw / 2)
  }
  if (minLeft < 0) {
    const dx = -minLeft
    for (let i = 0; i < centers.length; i++) centers[i] += dx
    for (const nl of noteLayout) nl.cx += dx
    maxRight += dx
  }
  const W = maxRight + padX
  const H = footerY + headerH + 30

  const parts = []
  // 生命线（画在最底层）
  participants.forEach((p, i) => {
    const x = centers[i]
    parts.push('  ' + sketchLineSvg(x, topY + headerH + 4, x, footerY - 4, `life-${p.id}`, {
      stroke: '#A3A8B5',
      width: 1.5,
      dash: '6 6',
      roughness: 0.7,
    }))
  })

  // 顶部与底部角色卡片
  participants.forEach((p, i) => {
    const pal = MARKER_PALETTE[i % MARKER_PALETTE.length]
    const w = pWidths[i], x = centers[i] - w / 2
    parts.push(`  <g class="actor" data-id="${esc(p.id)}">`)
    parts.push('  ' + sketchCardSvg(x, topY, w, headerH, `actor-top-${p.id}`, pal, { r: 10, shadowOffset: 4, strokeWidth: 1.9 }))
    parts.push(`    <text class="sk-node" x="${r1(centers[i])}" y="${r1(topY + headerH / 2 + 5)}" text-anchor="middle" font-size="13.5">${esc(p.label)}</text>`)
    parts.push('  </g>')
    // 底部呼应卡片（略轻量）
    parts.push(`  <g class="actor-bottom" data-id="${esc(p.id)}">`)
    parts.push('  ' + sketchCardSvg(x, footerY, w, headerH - 6, `actor-bot-${p.id}`, pal, { r: 9, shadowOffset: 3, strokeWidth: 1.6, highlight: false }))
    parts.push(`    <text class="sk-node" x="${r1(centers[i])}" y="${r1(footerY + (headerH - 6) / 2 + 4.5)}" text-anchor="middle" font-size="12.5">${esc(p.label)}</text>`)
    parts.push('  </g>')
  })

  // 消息与编号圆章
  messages.forEach((m, idx) => {
    const a = idxOf(m.from), b = idxOf(m.to)
    const y = msgY[idx]
    const fromPal = MARKER_PALETTE[a % MARKER_PALETTE.length]
    const lineColor = m.dashed ? '#5C6B7E' : fromPal.stroke
    const num = idx + 1

    if (a === b) {
      // 自调用小回环
      const x = centers[a]
      const loopPts = [[x, y - 6], [x + 36, y - 6], [x + 36, y + 20], [x + 4, y + 20]]
      const pd = sketchOrthoPath(loopPts, `msg-${idx}`, 8, 0.7)
      parts.push(`  <path d="${pd}" fill="none" stroke="${lineColor}" stroke-width="1.9" stroke-linecap="round"${m.dashed ? ' stroke-dasharray="6 4"' : ''} />`)
      parts.push('  ' + sketchArrowHead([x + 20, y + 20], [x + 3, y + 20], lineColor, 7.5, 1.9))
      const tw = measureText(m.text, 11.8, false) + 18
      parts.push(`  <rect x="${r1(x + 46)}" y="${r1(y - 6)}" width="${r1(tw)}" height="24" rx="6" fill="#FFFFFF" stroke="${lineColor}" stroke-width="1.1" opacity="0.96" />`)
      parts.push(`  <text class="sk-edge-lbl" x="${r1(x + 46 + tw / 2)}" y="${r1(y + 10)}" text-anchor="middle" font-size="11.8">${esc(m.text)}</text>`)
      // 序号徽章
      parts.push(`  <circle cx="${r1(x + 36)}" cy="${r1(y + 7)}" r="9.5" fill="${fromPal.badge}" stroke="${PAPER_BG}" stroke-width="1.5" />`)
      parts.push(`  <text x="${r1(x + 36)}" y="${r1(y + 10.8)}" text-anchor="middle" font-size="10" font-weight="700" fill="#FFFFFF">${num}</text>`)
    } else {
      const dir = b > a ? 1 : -1
      const x1 = centers[a] + dir * 4
      const x2 = centers[b] - dir * 5
      parts.push('  ' + sketchLineSvg(x1, y, x2, y, `msg-${idx}`, {
        stroke: lineColor,
        width: m.dashed ? 1.7 : 2.0,
        dash: m.dashed ? '6 4' : '',
        roughness: 0.75,
      }))
      parts.push('  ' + sketchArrowHead([x1, y], [x2, y], lineColor, 8.5, 2.0))
      const mx = (x1 + x2) / 2
      const tw = measureText(m.text, 12, false) + 22
      const badgeR = 9.5
      const pillW = tw + badgeR * 2 + 2
      const pillX = mx - pillW / 2
      parts.push(`  <rect x="${r1(pillX)}" y="${r1(y - 26)}" width="${r1(pillW)}" height="22" rx="11" fill="#FFFDF8" stroke="${mixHex(lineColor, '#FFFFFF', 0.45)}" stroke-width="1.15" />`)
      parts.push(`  <circle cx="${r1(pillX + 12)}" cy="${r1(y - 15)}" r="${badgeR}" fill="${fromPal.badge}" />`)
      parts.push(`  <text x="${r1(pillX + 12)}" y="${r1(y - 11.2)}" text-anchor="middle" font-size="10" font-weight="700" fill="#FFFFFF">${num}</text>`)
      parts.push(`  <text class="sk-edge-lbl" x="${r1(pillX + 24 + (pillW - 28) / 2)}" y="${r1(y - 11)}" text-anchor="middle" font-size="12">${esc(m.text)}</text>`)
    }
  })

  // 暖黄漫画便利贴 Note
  noteLayout.forEach((nl, ni) => {
    const x = nl.cx - nl.w / 2
    const pal = { fill: '#FFF7D1', stroke: '#B07E15', shadow: '#EFDDA0' }
    parts.push(`  <g class="seq-note">`)
    parts.push('  ' + sketchCardSvg(x, nl.y, nl.w, nl.h, `note-${ni}`, pal, { r: 8, shadowOffset: 3, strokeWidth: 1.5, highlight: false, double: false }))
    nl.lines.forEach((l, li) => {
      parts.push(`    <text x="${r1(nl.cx)}" y="${r1(nl.y + 20 + li * 17)}" text-anchor="middle" font-size="11.6" font-weight="500" fill="#6E4E0B">${esc(l)}</text>`)
    })
    parts.push('  </g>')
  })

  const svg = wrapSvg(W, H, parts.join('\n'), path.basename(outPath))
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, svg, 'utf-8')
  console.log(`rendered sketch sequence ${outPath} (${Math.round(W)}x${Math.round(H)})`)
}

// ==================== Flowchart / Graph 解析 ====================
function parseFlowchart(text) {
  const rawDir = /(?:graph|flowchart)\s+(TD|LR|TB|RL)/.exec(text)?.[1] || 'TD'
  const dir = rawDir === 'LR' || rawDir === 'RL' ? 'LR' : 'TD'
  const nodes = new Map()
  const clusters = new Map()
  const edges = []
  const stack = []
  const styles = { nodes: {}, clusters: {} }

  const curCluster = () => (stack.length ? stack[stack.length - 1] : null)

  function addNode(id, label, shape) {
    const cid = curCluster()
    if (!nodes.has(id)) {
      const lines = label ? label.split('\\n') : [id]
      nodes.set(id, { id, label: label || id, lines, shape: shape || 'rectangle', cluster: cid })
      if (cid) clusters.get(cid).members.push(id)
    } else {
      const n = nodes.get(id)
      if (label) {
        n.label = label
        n.lines = label.split('\\n')
      }
      if (shape) n.shape = shape
      // 如果之前在子图外被连线提前引用、现在在子图内正式定义，归入当前子图
      if (!n.cluster && cid) {
        n.cluster = cid
        clusters.get(cid).members.push(id)
      }
    }
  }

  function parseEndpoint(tok) {
    tok = tok.trim()
    if (!tok) return null
    let m
    // 圆柱体 ID[("text")]
    if ((m = /^([\w-]+)\[\("([^"]*)"\)\]$/.exec(tok))) { addNode(m[1], m[2], 'cylinder'); return m[1] }
    // 圆形 ID(("text")) / ID((text))
    if ((m = /^([\w-]+)\(\(([^)]*)\)\)$/.exec(tok))) { addNode(m[1], m[2].replace(/^"|"$/g, ''), 'stadium'); return m[1] }
    // 胶囊/圆角 ID(["text"]) 或 ID("text")
    if ((m = /^([\w-]+)\(\["([^"]*)"\]\)$/.exec(tok))) { addNode(m[1], m[2], 'stadium'); return m[1] }
    if ((m = /^([\w-]+)\("([^"]*)"\)$/.exec(tok))) { addNode(m[1], m[2], 'round'); return m[1] }
    // 菱形 ID{"text"} 或 矩形 ID["text"]
    if ((m = /^([\w-]+)\{"([^"]*)"\}$/.exec(tok))) { addNode(m[1], m[2], 'diamond'); return m[1] }
    if ((m = /^([\w-]+)\["([^"]*)"\]$/.exec(tok))) { addNode(m[1], m[2], 'rectangle'); return m[1] }
    // 无引号简写
    if ((m = /^([\w-]+)\[([^\]]+)\]$/.exec(tok))) { addNode(m[1], m[2].replace(/^"|"$/g, ''), 'rectangle'); return m[1] }
    if ((m = /^([\w-]+)\{([^}]+)\}$/.exec(tok))) { addNode(m[1], m[2].replace(/^"|"$/g, ''), 'diamond'); return m[1] }
    if ((m = /^([\w-]+)$/.exec(tok))) {
      if (clusters.has(m[1])) return m[1]
      addNode(m[1], null)
      return m[1]
    }
    return null
  }

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || /^(graph|flowchart)\b/.test(line)) continue
    if (line.startsWith('%%')) {
      const cm = /^%%\s*colors:\s*(.+)$/.exec(line)
      if (cm) {
        for (const entry of cm[1].split(',')) {
          const nm = /^node\s+([\w-]+)\s*=\s*(#\w+)\s*\/\s*(#\w+)$/.exec(entry.trim())
          const cm2 = /^cluster\s+([\w-]+)\s*=\s*(#\w+)\s*\/\s*(#\w+)\s*\/\s*(#\w+)$/.exec(entry.trim())
          if (nm) styles.nodes[nm[1]] = { fill: nm[2], stroke: nm[3] }
          else if (cm2) styles.clusters[cm2[1]] = { fill: cm2[2], header: cm2[3], stroke: cm2[4] }
        }
      }
      continue
    }
    // 支持 mermaid 原生 style 行：style S01 fill:#E8F1FB,stroke:#3A6EA5,color:#17324D
    const sm = /^style\s+([\w-]+)\s+(.+)$/.exec(line)
    if (sm) {
      const id = sm[1]
      const kv = {}
      for (const pair of sm[2].split(',')) {
        const [k, v] = pair.split(':').map((s) => s.trim())
        if (k && v) kv[k] = v
      }
      if (kv.fill || kv.stroke) styles.nodes[id] = { fill: kv.fill, stroke: kv.stroke }
      continue
    }
    const sg = /^subgraph\s+([\w-]+)(?:\s*\["([^"]*)"\]|\s+(.+))?$/.exec(line)
    if (sg) {
      clusters.set(sg[1], { id: sg[1], label: (sg[2] || sg[3] || sg[1]).trim(), members: [] })
      stack.push(sg[1])
      continue
    }
    if (line === 'end') { stack.pop(); continue }
    if (/^classDef\b|^class\b|^direction\b|^linkStyle\b/.test(line)) continue

    // 解析链式连线 A --> B --> C / ==> / <==> / <--> / --- / -.label.-> / -.-> / -->|label| / -- label --> / == label ==>
    const tokenRe = /(<==>|==>|-\.([^.]*)\.->|-\.->|<-->|--\s+([^->][^\n]*?)\s+-->|==\s+([^=>][^\n]*?)\s+==>|-->|---)(\|"([^"]*)"\||\|([^|]*)\|)?/g
    const parts = []
    let m, last = 0
    while ((m = tokenRe.exec(line))) {
      parts.push({
        tok: line.slice(last, m.index).trim(),
        op: m[1],
        label: (m[6] || m[7] || m[2] || m[3] || m[4] || '').trim(),
      })
      last = tokenRe.lastIndex
    }
    parts.push({ tok: line.slice(last).trim(), op: null, label: '' })
    if (parts.length > 1) {
      const ids = parts.map((p) => parseEndpoint(p.tok))
      for (let i = 0; i < parts.length - 1; i++) {
        if (!ids[i] || !ids[i + 1]) continue
        let style = 'normal', bidir = false, noArrow = false
        if (parts[i].op.startsWith('==')) style = 'thick'
        else if (parts[i].op === '<==>') { style = 'thick'; bidir = true }
        else if (parts[i].op === '<-->') { bidir = true }
        else if (parts[i].op === '---') { noArrow = true }
        else if (parts[i].op.startsWith('-.')) style = 'dotted'
        edges.push({ from: ids[i], to: ids[i + 1], style, label: parts[i].label, bidir, noArrow })
      }
    } else {
      parseEndpoint(line)
    }
  }

  return { dir, nodes: [...nodes.values()], clusters: [...clusters.values()], edges, styles }
}

// 检测是否属于「多阶段纵向泳道图」（如 08_手搓Agent 总览：多个 subgraph 串成 ==> 链，且每个 subgraph 内部成员较少）
function isSwimlaneCandidate(graph) {
  if (graph.dir !== 'TD' || graph.clusters.length < 3) return false
  const freeNodes = graph.nodes.filter((n) => !n.cluster)
  if (freeNodes.length > 0) return false
  const clusterIds = new Set(graph.clusters.map((c) => c.id))
  const crossEdges = graph.edges.filter((e) => !clusterIds.has(e.from) && !clusterIds.has(e.to))
  const crossClusterNodeEdges = crossEdges.filter((e) => {
    const a = graph.nodes.find((n) => n.id === e.from)?.cluster
    const b = graph.nodes.find((n) => n.id === e.to)?.cluster
    return a && b && a !== b
  })
  if (crossClusterNodeEdges.length > 0) return false
  const maxMembers = Math.max(...graph.clusters.map((c) => c.members.length))
  return maxMembers <= 4
}

// 专门渲染「阶段泳道图」：每个 subgraph 一行，内部节点横向排开，视觉极其紧凑高级
function renderSwimlane(graph, outPath) {
  const { clusters, nodes, edges, styles } = graph
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const nw = new Map(), nh = new Map()
  for (const n of nodes) {
    const maxLineW = Math.max(...n.lines.map((l, i) => measureText(l, i === 0 ? 13 : 11.5, i === 0)))
    nw.set(n.id, Math.max(170, Math.ceil(maxLineW + 34)))
    nh.set(n.id, 30 + n.lines.length * 19)
  }

  const cardGapX = 44
  const padInnerX = 24
  const hdrOffset = 34
  const padBottom = 18
  const laneGapY = 38
  const lanePadX = 36

  // 统一泳道宽度，海报式齐整！
  let maxLaneW = 0
  for (const c of clusters) {
    const membersW = c.members.reduce((s, id) => s + nw.get(id), 0) + cardGapX * Math.max(0, c.members.length - 1) + padInnerX * 2
    const hdrW = measureText(c.label, 13, true) + 60
    maxLaneW = Math.max(maxLaneW, membersW, hdrW)
  }

  let curY = 38
  const laneBoxes = new Map()
  const pos = new Map()

  clusters.forEach((c, ci) => {
    const rowH = Math.max(...c.members.map((id) => nh.get(id)))
    const laneH = hdrOffset + rowH + padBottom
    const laneX = lanePadX
    laneBoxes.set(c.id, { x: laneX, y: curY, w: maxLaneW, h: laneH, ci })

    const totalMembersW = c.members.reduce((s, id) => s + nw.get(id), 0) + cardGapX * Math.max(0, c.members.length - 1)
    let x = laneX + (maxLaneW - totalMembersW) / 2
    c.members.forEach((id) => {
      const h = nh.get(id), w = nw.get(id)
      pos.set(id, { x, y: curY + hdrOffset + (rowH - h) / 2, w, h, cx: x + w / 2, cy: curY + hdrOffset + rowH / 2 })
      x += w + cardGapX
    })
    curY += laneH + laneGapY
  })

  const W = maxLaneW + lanePadX * 2
  const H = curY - laneGapY + 34
  const parts = []

  // 1) 泳道分组框 + 胶带标题签
  clusters.forEach((c, ci) => {
    const b = laneBoxes.get(c.id)
    const pal = MARKER_PALETTE[ci % MARKER_PALETTE.length]
    const lanePal = {
      fill: mixHex(pal.fill, PAPER_BG, 0.58),
      stroke: mixHex(pal.stroke, '#9AA3B2', 0.45),
      shadow: 'transparent',
    }
    parts.push(`  <g class="subgraph" data-id="${esc(c.id)}">`)
    parts.push('  ' + sketchCardSvg(b.x, b.y, b.w, b.h, `lane-${c.id}`, lanePal, {
      r: 14, shadowOffset: 0, strokeWidth: 1.5, dash: '7 5', highlight: false, double: false,
    }))
    // 顶部和纸胶带标题标签
    const tw = measureText(c.label, 12.8, true) + 30
    const tx = b.x + 18, ty = b.y - 13
    parts.push(`    <rect x="${r1(tx + 2)}" y="${r1(ty + 2)}" width="${r1(tw)}" height="26" rx="7" fill="${pal.shadow}" opacity="0.65" />`)
    parts.push(`    <rect x="${r1(tx)}" y="${r1(ty)}" width="${r1(tw)}" height="26" rx="7" fill="${pal.tape}" stroke="${pal.stroke}" stroke-width="1.4" />`)
    parts.push(`    <text class="sk-title" x="${r1(tx + tw / 2)}" y="${r1(ty + 17.2)}" text-anchor="middle" font-size="12.6" fill="${pal.stroke}">${esc(c.label)}</text>`)
    parts.push('  </g>')
  })

  // 2) 泳道间箭头 + 内部横向箭头
  for (const e of edges) {
    const aL = laneBoxes.get(e.from), bL = laneBoxes.get(e.to)
    if (aL && bL) {
      const x = aL.x + aL.w / 2
      const y1 = aL.y + aL.h + 2, y2 = bL.y - 13
      const pal = MARKER_PALETTE[aL.ci % MARKER_PALETTE.length]
      parts.push('  ' + sketchLineSvg(x, y1, x, y2, `le-${e.from}-${e.to}`, { stroke: pal.stroke, width: 2.6, roughness: 0.7 }))
      parts.push('  ' + sketchArrowHead([x, y1], [x, y2], pal.stroke, 9.5, 2.4))
      continue
    }
    const pa = pos.get(e.from), pb = pos.get(e.to)
    if (pa && pb) {
      const pal = MARKER_PALETTE[(laneBoxes.get(nodeMap.get(e.from)?.cluster)?.ci ?? 0) % MARKER_PALETTE.length]
      const x1 = pa.x + pa.w + 3, y1 = pa.cy
      const x2 = pb.x - 4, y2 = pb.cy
      parts.push('  ' + sketchLineSvg(x1, y1, x2, y2, `e-${e.from}-${e.to}`, {
        stroke: pal.stroke, width: e.style === 'thick' ? 2.4 : 1.9, dash: e.style === 'dotted' ? '5 4' : '', roughness: 0.65,
      }))
      parts.push('  ' + sketchArrowHead([x1, y1], [x2, y2], pal.stroke, 8, 2.0))
    }
  }

  // 3) 节点卡片
  let ni = 0
  for (const n of nodes) {
    const p = pos.get(n.id)
    const st = styles.nodes[n.id]
    const pal = st ? softenStyle(st.fill, st.stroke) : MARKER_PALETTE[ni % MARKER_PALETTE.length]
    ni++
    parts.push(`  <g class="node" data-id="${esc(n.id)}">`)
    parts.push('  ' + sketchCardSvg(p.x, p.y, p.w, p.h, `node-${n.id}`, pal, { r: 10, shadowOffset: 4, strokeWidth: 1.85 }))
    const lineH = 19
    const startY = p.cy - ((n.lines.length - 1) * lineH) / 2 + 4.5
    n.lines.forEach((l, li) => {
      const cls = li === 0 ? 'sk-node' : 'sk-sub'
      const fz = li === 0 ? 13 : 11.4
      parts.push(`    <text class="${cls}" x="${r1(p.cx)}" y="${r1(startY + li * lineH)}" text-anchor="middle" font-size="${fz}">${esc(l)}</text>`)
    })
    parts.push('  </g>')
  }

  const svg = wrapSvg(W, H, parts.join('\n'), path.basename(outPath))
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, svg, 'utf-8')
  console.log(`rendered sketch swimlane ${outPath} (${Math.round(W)}x${Math.round(H)})`)
}

// ==================== 通用 Flowchart 布局与手绘渲染 ====================
function renderFlowchart(graph, outPath) {
  if (isSwimlaneCandidate(graph)) {
    return renderSwimlane(graph, outPath)
  }

  const { nodes, clusters, edges, styles } = graph
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const clusterMap = new Map(clusters.map((c) => [c.id, c]))
  const isCluster = (id) => clusterMap.has(id)
  const LR = graph.dir === 'LR'

  // 估算节点尺寸
  const NW = new Map(), NH = new Map()
  for (const n of nodes) {
    const maxW = Math.max(...n.lines.map((l, i) => measureText(l, i === 0 ? 13 : 11.5, i === 0)))
    if (n.shape === 'diamond') {
      NW.set(n.id, Math.max(126, Math.ceil(maxW * 1.25 + 48)))
      NH.set(n.id, Math.max(66, 36 + n.lines.length * 18))
    } else if (n.shape === 'cylinder') {
      NW.set(n.id, Math.max(114, Math.ceil(maxW + 34)))
      NH.set(n.id, 38 + n.lines.length * 18)
    } else {
      NW.set(n.id, Math.max(108, Math.ceil(maxW + 36)))
      NH.set(n.id, 28 + n.lines.length * 19)
    }
  }

  // 回流边检测（DFS）
  const backEdges = new Set()
  const byFrom = new Map()
  edges.forEach((e, i) => {
    if (!e.bidir) {
      if (!byFrom.has(e.from)) byFrom.set(e.from, [])
      byFrom.get(e.from).push(i)
    }
  })
  const state = new Map()
  const dfs = (u) => {
    state.set(u, 1)
    for (const i of byFrom.get(u) || []) {
      const v = edges[i].to
      if (!state.get(v)) dfs(v)
      else if (state.get(v) === 1) backEdges.add(i)
    }
    state.set(u, 2)
  }
  for (const n of nodes) if (!state.get(n.id)) dfs(n.id)
  const active = edges.filter((_, i) => !backEdges.has(i))

  // 特殊检测：如果是 pure LR clusters（例如 Risk -> Value），保证每个 cluster 水平居中对齐、跨 cluster 的标签清晰居于通道中央！
  const rank = new Map(nodes.map((n) => [n.id, 0]))
  const bottomOf = (id) => (isCluster(id) ? Math.max(...clusterMap.get(id).members.map((m) => rank.get(m))) : rank.get(id))
  for (let iter = 0; iter < nodes.length + clusters.length + 2; iter++) {
    let changed = false
    for (const e of active) {
      if (e.bidir && isCluster(e.from) && isCluster(e.to)) continue
      const need = bottomOf(e.from) + 1
      if (isCluster(e.to)) {
        for (const mm of clusterMap.get(e.to).members) {
          if (rank.get(mm) < need) { rank.set(mm, need); changed = true }
        }
      } else if (rank.get(e.to) < need) {
        rank.set(e.to, need); changed = true
      }
    }
    if (!changed) break
  }

  // 把同一无入度链上的节点排到对齐行
  const maxRank = Math.max(0, ...nodes.map((n) => rank.get(n.id)))
  const flowSize = (n) => (LR ? NW.get(n.id) : NH.get(n.id))
  const crossSize = (n) => (LR ? NH.get(n.id) : NW.get(n.id))
  // 有标签边较多时自动拉开行距与列距，确保每个标签独享宽敞通道
  const labeledEdges = edges.filter((e) => e.label)
  const denseLabels = labeledEdges.length >= 3 && nodes.length <= 12
  const maxLabelW = labeledEdges.reduce((mx, e) => Math.max(mx, measureText(e.label, 11.5, false) + 22), 0)
  const VGAP = LR ? (denseLabels ? 86 : 56) : (denseLabels ? 82 : 48)
  const CGAP = denseLabels ? Math.max(66, Math.min(130, Math.round(maxLabelW * 0.78))) : 38

  const rows = Array.from({ length: maxRank + 1 }, () => [])
  for (const n of nodes) rows[rank.get(n.id)].push(n)

  const rowU = []
  let uc = 44
  for (let r = 0; r <= maxRank; r++) {
    const h = rows[r].length ? Math.max(...rows[r].map(flowSize)) : 0
    rowU[r] = uc
    // 若相邻 rank 切换 cluster，额外留出足够放胶带标签与箭头标签的呼吸通道！
    const prevClusters = new Set(rows[r].map((n) => n.cluster || ''))
    const nextClusters = r + 1 <= maxRank ? new Set(rows[r + 1].map((n) => n.cluster || '')) : new Set()
    const leavingCluster = r + 1 <= maxRank && [...prevClusters].some((c) => c && !nextClusters.has(c))
    const enteringCluster = r + 1 <= maxRank && [...nextClusters].some((c) => c && !prevClusters.has(c))
    const hasCrossLabel = active.some((e) => {
      const a = nodeMap.get(e.from), b = nodeMap.get(e.to)
      return a && b && rank.get(a.id) === r && rank.get(b.id) === r + 1 && e.label && a.cluster !== b.cluster
    })
    // LR 模式下确保带文字的边有足够水平宽度放下整个胶囊标签，不压两边卡片
    let lrLabelPad = 0
    if (LR) {
      for (const e of active) {
        const a = nodeMap.get(e.from), b = nodeMap.get(e.to)
        if (a && b && rank.get(a.id) === r && rank.get(b.id) === r + 1 && e.label) {
          lrLabelPad = Math.max(lrLabelPad, measureText(e.label, 11.5, false) + 40 - VGAP)
        }
      }
    }
    uc += h + VGAP
      + lrLabelPad
      + (leavingCluster ? (LR ? 50 : 34) : 0)
      + (enteringCluster ? (LR ? 54 : 58) : 0)
      + (hasCrossLabel ? (LR ? 96 : 26) : 0)
  }

  // 分配 band（列/泳道）：把同一链条上的自由节点尽量塞进同一个主列并居中对齐，主干链笔直飒爽！
  const bandOf = (n) => n.cluster || `__free_${n.id}`
  const bandIds = new Set(nodes.map(bandOf))
  const bandOrder = [...bandIds].sort((a, b) => {
    const ia = clusters.findIndex((c) => c.id === a)
    const ib = clusters.findIndex((c) => c.id === b)
    if (ia >= 0 && ib >= 0) return ia - ib
    if (ia >= 0) return -1
    if (ib >= 0) return 1
    // 自由节点按 rank 排序，确保主链先后顺序连续分配到同一列
    const na = nodes.find((n) => bandOf(n) === a)
    const nb = nodes.find((n) => bandOf(n) === b)
    return (rank.get(na.id) - rank.get(nb.id)) || (nodes.indexOf(na) - nodes.indexOf(nb))
  })

  const bandV = new Map(), bandC = new Map(), bandCol = new Map()
  const columns = []
  const GAPX = 56
  for (const b of bandOrder) {
    const bNodes = nodes.filter((n) => bandOf(n) === b)
    const ranks = [...new Set(bNodes.map((n) => rank.get(n.id)))]
    let w = 0
    for (const r of ranks) {
      const rn = bNodes.filter((n) => rank.get(n.id) === r)
      w = Math.max(w, rn.reduce((s, n) => s + crossSize(n), 0) + CGAP * (rn.length - 1))
    }
    const hdr = clusterMap.get(b)
    if (hdr && !LR) w = Math.max(w, measureText(hdr.label, 12.6, true) + 52)
    bandC.set(b, w)
    const span = { min: Math.min(...ranks), max: Math.max(...ranks) }
    let col = columns.find((c) => !c.occupied.some((o) => span.min <= o.max && o.min <= span.max))
    if (!col) {
      const vStart = columns.length ? Math.max(...columns.map((c) => c.end)) + GAPX : 42
      col = { occupied: [], v: vStart, maxW: w, end: vStart + w }
      columns.push(col)
    } else {
      col.maxW = Math.max(col.maxW, w)
      col.end = col.v + col.maxW
    }
    bandV.set(b, col.v)
    bandCol.set(b, col)
    col.occupied.push({ ...span, w })
  }
  // 依据每列最终 maxW 重新计算列起点，确保宽节点不会撞到右列
  let colCursor = 42
  for (const col of columns) {
    col.v = colCursor
    col.end = col.v + col.maxW
    colCursor = col.end + GAPX
  }

  // 同列内所有 band 居中对齐！
  const pos = new Map()
  for (const b of bandOrder) {
    const bNodes = nodes.filter((n) => bandOf(n) === b)
    const ranks = [...new Set(bNodes.map((n) => rank.get(n.id)))].sort((a, b2) => a - b2)
    const col = bandCol.get(b)
    const baseV = col.v + (col.maxW - bandC.get(b)) / 2
    for (const r of ranks) {
      const rn = bNodes.filter((n) => rank.get(n.id) === r)
      const total = rn.reduce((s, n) => s + crossSize(n), 0) + CGAP * (rn.length - 1)
      let v = baseV + (bandC.get(b) - total) / 2
      for (const n of rn) {
        pos.set(n.id, { u: rowU[r], v, fs: flowSize(n), cs: crossSize(n), w: NW.get(n.id), h: NH.get(n.id) })
        v += crossSize(n) + CGAP
      }
    }
  }
  for (const p of pos.values()) {
    p.uMax = p.u + p.fs; p.vMax = p.v + p.cs; p.uC = p.u + p.fs / 2; p.vC = p.v + p.cs / 2
    if (LR) { p.x = p.u; p.y = p.v } else { p.x = p.v; p.y = p.u }
    p.cx = p.x + p.w / 2; p.cy = p.y + p.h / 2
  }

  // 子图外框（顶部留出充足空间放胶带标签）
  const box = new Map()
  for (const c of clusters) {
    const ps = c.members.map((m) => pos.get(m)).filter(Boolean)
    if (!ps.length) continue
    const x1 = Math.min(...ps.map((p) => p.x)) - 22
    const x2 = Math.max(...ps.map((p) => p.x + p.w)) + 22
    const y1 = Math.min(...ps.map((p) => p.y)) - 34
    const y2 = Math.max(...ps.map((p) => p.y + p.h)) + 20
    const minHdrW = measureText(c.label, 12.6, true) + 46
    const w = Math.max(x2 - x1, minHdrW)
    const cx = (x1 + x2) / 2
    const bx = cx - w / 2, by = y1, bh = y2 - y1
    box.set(c.id, {
      x: bx, y: by, w, h: bh,
      u: LR ? bx : by, v: LR ? by : bx,
      fs: LR ? w : bh, cs: LR ? bh : w,
      uMax: LR ? bx + w : by + bh, vMax: LR ? by + bh : bx + w,
      uC: LR ? bx + w / 2 : by + bh / 2, vC: LR ? by + bh / 2 : bx + w / 2,
    })
  }

  // 若是两个纯粹横向排列的簇且同一链条，强制同步簇高度与 y 中心，告别高低错位！
  if (LR && clusters.length >= 2) {
    const sameTrack = columns.length === 1
    if (sameTrack) {
      const minY = Math.min(...[...box.values()].map((b) => b.y))
      const maxH = Math.max(...[...box.values()].map((b) => b.h))
      for (const c of clusters) {
        const b = box.get(c.id)
        if (!b) continue
        const dy = (minY + maxH / 2) - (b.y + b.h / 2)
        if (Math.abs(dy) > 0.5) {
          b.y += dy; b.v = b.y; b.vMax = b.y + b.h; b.vC = b.y + b.h / 2
          for (const mid of c.members) {
            const p = pos.get(mid)
            p.y += dy; p.cy += dy; p.v = p.y; p.vMax = p.y + p.h; p.vC = p.y + p.h / 2
          }
        }
      }
    }
  }

  // 路由连线
  let backSeq = 0
  function routeEdge(e, idx) {
    const a = box.get(e.from) || pos.get(e.from)
    const b = box.get(e.to) || pos.get(e.to)
    if (!a || !b) return []
    const toXY = (u, v) => (LR ? [u, v] : [v, u])

    if (backEdges.has(idx)) {
      const aC = box.get(nodeMap.get(e.from)?.cluster)
      const bC = box.get(nodeMap.get(e.to)?.cluster)
      const fromRight = nodeMap.get(e.from)?.shape === 'diamond' ? a.vMax + 8 : a.vMax
      const xc = Math.max(a.vMax, b.vMax, aC?.vMax ?? -Infinity, bC?.vMax ?? -Infinity) + 34 + (backSeq++ * 24)
      return [toXY(a.uC, fromRight), toXY(a.uC, xc), toXY(b.uC, xc), toXY(b.uC, b.vMax + 4)]
    }

    // 同一层（same rank）节点：直接从侧边水平相连，绝不从底部穿过去压住邻居！
    if (Math.abs(a.uC - b.uC) < 6) {
      if (a.vC < b.vC) return [toXY(a.uC, a.vMax + 3), toXY(b.uC, b.v - 4)]
      return [toXY(a.uC, a.v - 3), toXY(b.uC, b.vMax + 4)]
    }

    // 同一水平的 LR 跨簇直连（避开标签遮挡）
    const nFrom = nodeMap.get(e.from), nTo = nodeMap.get(e.to)
    if (LR && nFrom && nTo && nFrom.cluster !== nTo.cluster && Math.abs(a.vC - b.vC) < 4) {
      return [toXY(a.uMax + 3, a.vC), toXY(b.u - 4, b.vC)]
    }

    // 反向/跨层回退（非 DFS 回流但几何上目标在源上游）
    if (a.uMax > b.u + 4) {
      const xc = Math.max(a.vMax, b.vMax) + 28 + (backSeq++ * 22)
      return [toXY(a.uC, a.vMax + 2), toXY(a.uC, xc), toXY(b.uC, xc), toXY(b.uC, b.vMax + 4)]
    }

    // 普通前向连接
    if (Math.abs(a.vC - b.vC) < 3) {
      return [toXY(a.uMax + 2, a.vC), toXY(b.u - 4, b.vC)]
    }
    const mid = (a.uMax + b.u) / 2
    return [toXY(a.uMax + 2, a.vC), toXY(mid, a.vC), toXY(mid, b.vC), toXY(b.u - 4, b.vC)]
  }

  // 如果出边是从 diamond 底部出来的，给它留足尖角距离
  function routeStartOffset(e, pt) {
    const n = nodeMap.get(e.from)
    if (n?.shape === 'diamond' && !LR) return [pt[0], pt[1] + 6]
    return pt
  }
  const routes = edges.map((e, i) => {
    const pts = routeEdge(e, i)
    if (!backEdges.has(i) && pts.length >= 2) pts[0] = routeStartOffset(e, pts[0])
    return pts
  })
  const labelBox = (e, pts) => {
    if (!e.label || pts.length < 2) return null
    const tw = measureText(e.label, 11.5, false) + 18
    // 选最长的一段放标签，保证干净不压箭头头！
    let bestI = 0, bestL = -1
    for (let i = 0; i < pts.length - 1; i++) {
      const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
      if (l > bestL) { bestL = l; bestI = i }
    }
    const p1 = pts[bestI], p2 = pts[bestI + 1]
    return { mx: (p1[0] + p2[0]) / 2, my: (p1[1] + p2[1]) / 2, w: tw, h: 22 }
  }

  // 计算画布边界并平移留白
  const xs = [], ys = []
  for (const p of pos.values()) { xs.push(p.x - 10, p.x + p.w + 14); ys.push(p.y - 16, p.y + p.h + 16) }
  for (const b of box.values()) { xs.push(b.x - 10, b.x + b.w + 14); ys.push(b.y - 22, b.y + b.h + 14) }
  routes.forEach((pts, i) => {
    for (const pt of pts) { xs.push(pt[0]); ys.push(pt[1]) }
    const lb = labelBox(edges[i], pts)
    if (lb) { xs.push(lb.mx - lb.w / 2, lb.mx + lb.w / 2); ys.push(lb.my - 14, lb.my + 14) }
  })
  const minX = Math.min(...xs), minY = Math.min(...ys)
  const shiftX = 32 - minX, shiftY = 30 - minY
  const W = Math.max(...xs) + shiftX + 34
  const H = Math.max(...ys) + shiftY + 34

  const parts = []
  const tapeParts = []
  const labelParts = []
  // 1) 子图虚线外框（底层），胶带标签单独放 tapeParts（画在连线之上，避免竖线划字！）
  clusters.forEach((c, ci) => {
    const b = box.get(c.id)
    if (!b) return
    const cst = styles.clusters[c.id]
    const pal = cst ? softenStyle(cst.fill, cst.stroke) : MARKER_PALETTE[ci % MARKER_PALETTE.length]
    const cPal = {
      fill: cst ? mixHex(cst.fill, PAPER_BG, 0.42) : mixHex(pal.fill, PAPER_BG, 0.58),
      stroke: pal.stroke,
      shadow: 'transparent',
    }
    const x = b.x + shiftX, y = b.y + shiftY
    parts.push(`  <g class="subgraph" data-id="${esc(c.id)}">`)
    parts.push('  ' + sketchCardSvg(x, y, b.w, b.h, `sg-${c.id}`, cPal, {
      r: 14, shadowOffset: 0, strokeWidth: 1.65, dash: '7 5', highlight: false, double: false,
    }))
    parts.push('  </g>')
    const tw = measureText(c.label, 12.6, true) + 28
    const tx = x + 16, ty = y - 13
    tapeParts.push(`  <g class="subgraph-tape" data-id="${esc(c.id)}">`)
    tapeParts.push(`    <rect x="${r1(tx + 2)}" y="${r1(ty + 2)}" width="${r1(tw)}" height="25" rx="7" fill="${pal.shadow}" opacity="0.65" />`)
    tapeParts.push(`    <rect x="${r1(tx)}" y="${r1(ty)}" width="${r1(tw)}" height="25" rx="7" fill="${pal.tape}" stroke="${pal.stroke}" stroke-width="1.4" />`)
    tapeParts.push(`    <text class="sk-title" x="${r1(tx + tw / 2)}" y="${r1(ty + 16.8)}" text-anchor="middle" font-size="12.4" fill="${pal.stroke}">${esc(c.label)}</text>`)
    tapeParts.push('  </g>')
  })

  // 路由前收集边标签并做简单防碰撞轻推，避免相邻标签互相打架
  const placedLabels = []
  edges.forEach((e, i) => {
    const rawPts = routes[i]
    if (!rawPts.length) return
    const pts = rawPts.map(([px, py]) => [px + shiftX, py + shiftY])
    const d = sketchOrthoPath(pts, `edge-${i}-${e.from}-${e.to}`, 12, 0.85)
    const color = e.style === 'dotted' ? '#667085' : INK_LINE
    const sw = e.style === 'thick' ? 2.5 : 1.85
    const da = e.style === 'dotted' ? ' stroke-dasharray="6 5"' : ''
    parts.push(`  <path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${da} />`)
    if (!e.noArrow) {
      parts.push('  ' + sketchArrowHead(pts[pts.length - 2], pts[pts.length - 1], color, 8.5, Math.max(1.85, sw * 0.92)))
    }
    if (e.bidir) {
      parts.push('  ' + sketchArrowHead(pts[1], pts[0], color, 8.5, Math.max(1.85, sw * 0.92)))
    }
    const lb = labelBox(e, pts)
    if (lb) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const hit = placedLabels.find((o) => Math.abs(o.mx - lb.mx) < (o.w + lb.w) / 2 + 4 && Math.abs(o.my - lb.my) < 23)
        if (!hit) break
        lb.my += 25
      }
      placedLabels.push(lb)
      labelParts.push(`  <g class="edge-label">`)
      labelParts.push(`    <rect x="${r1(lb.mx - lb.w / 2)}" y="${r1(lb.my - 11)}" width="${r1(lb.w)}" height="22" rx="11" fill="#FFFDF8" stroke="#C7BEB0" stroke-width="1.2" opacity="0.97" />`)
      labelParts.push(`    <text class="sk-edge-lbl" x="${r1(lb.mx)}" y="${r1(lb.my + 4)}" text-anchor="middle" font-size="11.4">${esc(e.label)}</text>`)
      labelParts.push(`  </g>`)
    }
  })

  // 3) 节点（带漫画硬阴影与柔彩马克笔填充）
  nodes.forEach((n, ni) => {
    const p = pos.get(n.id)
    const x = p.x + shiftX, y = p.y + shiftY, cx = x + p.w / 2, cy = y + p.h / 2
    const st = styles.nodes[n.id]
    const clusterIdx = clusters.findIndex((c) => c.id === n.cluster)
    const pal = st
      ? softenStyle(st.fill, st.stroke)
      : MARKER_PALETTE[(clusterIdx >= 0 ? clusterIdx : ni) % MARKER_PALETTE.length]

    parts.push(`  <g class="node" data-id="${esc(n.id)}" data-shape="${n.shape}">`)
    if (n.shape === 'diamond') {
      parts.push('  ' + sketchDiamondSvg(cx, cy, p.w / 2 + 6, p.h / 2 + 8, `node-${n.id}`, pal))
    } else if (n.shape === 'cylinder') {
      parts.push('  ' + sketchCylinderSvg(x, y, p.w, p.h, `node-${n.id}`, pal))
    } else {
      const r = n.shape === 'stadium' ? Math.min(22, p.h / 2) : 10
      parts.push('  ' + sketchCardSvg(x, y, p.w, p.h, `node-${n.id}`, pal, { r, shadowOffset: 4, strokeWidth: 1.85 }))
    }
    const lineH = 19
    const startY = cy - ((n.lines.length - 1) * lineH) / 2 + 4.5
    n.lines.forEach((l, li) => {
      const cls = li === 0 ? 'sk-node' : 'sk-sub'
      const fz = li === 0 ? 13 : 11.4
      parts.push(`    <text class="${cls}" x="${r1(cx)}" y="${r1(startY + li * lineH)}" text-anchor="middle" font-size="${fz}">${esc(l)}</text>`)
    })
    parts.push('  </g>')
  })
  // 和纸胶带标题与边标签置于顶层，绝不被连线或节点遮挡！
  parts.push(...tapeParts)
  parts.push(...labelParts)

  const svg = wrapSvg(W, H, parts.join('\n'), path.basename(outPath))
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, svg, 'utf-8')
  console.log(`rendered sketch flowchart ${outPath} (${Math.round(W)}x${Math.round(H)})`)
}

// ==================== CLI 入口 ====================
function renderFile(inPath, outPath) {
  const text = fs.readFileSync(inPath, 'utf-8')
  const firstLine = text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('%%')) || ''
  if (firstLine.startsWith('sequenceDiagram')) {
    renderSequence(text, outPath)
  } else {
    renderFlowchart(parseFlowchart(text), outPath)
  }
}

const [, , inPath, outPath] = process.argv
if (inPath === '--all') {
  const walk = (dir) => {
    const res = []
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'docs') continue
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) res.push(...walk(full))
      else if (ent.name.endsWith('.mmd') && full.includes(`${path.sep}img${path.sep}diagrams${path.sep}`)) res.push(full)
    }
    return res
  }
  const files = walk(process.cwd()).sort()
  let ok = 0, fail = 0
  for (const f of files) {
    const out = f.replace(/\.mmd$/, '.svg')
    try {
      renderFile(f, out)
      ok++
    } catch (err) {
      fail++
      console.error(`FAIL ${f}:`, err.message)
    }
  }
  console.log(`\nDONE: ${ok} rendered, ${fail} failed (total ${files.length})`)
  process.exit(fail ? 1 : 0)
}
if (!inPath || !outPath) {
  console.error('用法: node scripts/render-sketch.mjs <in.mmd> <out.svg>  或  node scripts/render-sketch.mjs --all')
  process.exit(1)
}
renderFile(inPath, outPath)
