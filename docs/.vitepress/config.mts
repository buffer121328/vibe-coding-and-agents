// docs/.vitepress/config.mts —— VitePress 站点配置（侧边栏按章节自动生成）
import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// docs/ 根目录（本文件位于 docs/.vitepress/config.mts）
const docsRoot = join(fileURLToPath(new URL('..', import.meta.url)))

function firstHeading(file: string): string {
  const m = readFileSync(file, 'utf-8').match(/^#\s+(.+)$/m)
  return m ? m[1].trim() : ''
}

// 自动扫描 docs/ 下已同步的章节，生成单个章节的侧边栏分组（新增章节/文章无需改配置）
const chapterDirs = readdirSync(docsRoot)
  .filter((d: string) => {
    if (!/^\d{2}_/.test(d) || !statSync(join(docsRoot, d)).isDirectory()) return false
    // 空章节目录（例如仅保留占位的 FastMCP 目录）不进入导航，也不阻断构建。
    return readdirSync(join(docsRoot, d)).some((f: string) => f.endsWith('.md'))
  })
  .sort()

function chapterGroup(dir: string) {
  const files = readdirSync(join(docsRoot, dir))
    .filter((f: string) => f.endsWith('.md'))
    .sort()
  const items = files.map((f: string) => {
    const isIndex = f === 'index.md'
    const link = isIndex ? `/${dir}/` : `/${dir}/${f.replace(/\.md$/, '')}`
    const title = firstHeading(join(docsRoot, dir, f)) || f.replace(/\.md$/, '')
    return { text: title, link }
  })
  return { text: dir.replace(/^\d{2}_/, ''), items }
}

// 学习路径六大类（与根 README「章节导览：按学习路径分类」保持一致）
const categories = [
  { text: '🧭 入门概念', full: '🧭 入门概念（打地基）', link: '/01_发展之路/', prefixes: ['01_', '02_', '03_'] },
  { text: '🛠️ 主流工具实战', full: '🛠️ 主流工具实战（多备几把趁手的刀）', link: '/04_Dify实战/', prefixes: ['04_', '05_', '06_', '07_'] },
  { text: '🏭 主流 Agent 框架', full: '🏭 主流 Agent 框架（底层实现、框架编排与知识库工程）', link: '/08_手搓Agent/', prefixes: ['08_', '09_', '10_', '11_'] },
  { text: '🧩 MCP 与 Agent 实战', full: '🧩 MCP 与 Agent 实战（FastMCP 服务与 Pi Agent）', link: '/12_FastMCP搭建MCP服务/', prefixes: ['12_', '13_'] },
  { text: '💆 对 Agent 与 AI 的思考', full: '💆 对 Agent 与 AI 的思考与高效驾驭（认知碰撞与实战指南）', link: '/14_如何做一个自己的项目/', prefixes: ['14_', '15_', '16_'] },
  { text: '🧪 Agent 开发面试题', full: '🧪 Agent 开发面试题（基础内功与业务选型）', link: '/17_面试题/', prefixes: ['17_'] },
]

// 某个分类的侧边栏（仅该分类下的各章节子页）
function categorySidebar(cat: (typeof categories)[number]) {
  return {
    text: cat.full,
    collapsed: false,
    items: cat.prefixes.flatMap((p) =>
      chapterDirs.filter((d: string) => d.startsWith(p)).map(chapterGroup),
    ),
  }
}

// 导航下拉菜单里的章节项：取该章 index.md 的一级标题，截取「——」前的短标题
// （不带 link、只带 items 的导航项会被 VitePress 渲染为 VPFlyout，鼠标移入即展开）
function chapterNavItem(dir: string) {
  const indexFile = join(docsRoot, dir, 'index.md')
  const title = statSync(indexFile).isFile()
    ? firstHeading(indexFile) || dir.replace(/^\d{2}_/, '')
    : dir.replace(/^\d{2}_/, '')
  return { text: title.split('——')[0].trim(), link: `/${dir}/` }
}

function chapterDirsOf(prefixes: string[]) {
  return prefixes.flatMap((p) => chapterDirs.filter((d: string) => d.startsWith(p)))
}

// VitePress 侧边栏支持「按路径前缀的对象」形式：把每个章节路由指向其所属分类，
// 这样点顶部哪一类，侧边栏就只显示该类的子章节
const sidebar: Record<string, { text: string; collapsed: boolean; items: unknown[] }[]> = {}
for (const cat of categories) {
  for (const p of cat.prefixes) {
    sidebar[`/${p}`] = [categorySidebar(cat)]
  }
}

export default withMermaid(defineConfig({
  lang: 'zh-CN',
  title: 'Vibe Coding 与 AI Agent 全景知识库',
  description: 'AI 辅助编程与 Agent 智能体全景教学知识库',
  base: '/vibe-coding-and-agents/',
  cleanUrls: true,
  lastUpdated: true,
  ignoreDeadLinks: true, // 书稿中存在指向项目子文件/未同步页面的交叉引用，跳过死链检查

  // 站点规范地址：sitemap / canonical / og:url 都基于它生成（GitHub Pages 项目站）
  sitemap: {
    hostname: 'https://buffer121328.github.io/vibe-coding-and-agents/',
    lastUpdated: true,
  },

  head: [
    // SEO 兜底：全站默认的 Open Graph / Twitter 卡片（每页 description 由 transformHead 注入）
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'Vibe Coding 与 AI Agent 全景知识库' }],
    ['meta', { property: 'og:image', content: 'https://buffer121328.github.io/vibe-coding-and-agents/og-image.png' }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:image', content: 'https://buffer121328.github.io/vibe-coding-and-agents/og-image.png' }],
    ['link', { rel: 'icon', type: 'image/png', href: '/vibe-coding-and-agents/favicon.png' }],
  ],

  // 每页注入独立的 og:title / og:url / canonical，避免搜索引擎把所有页当成同一摘要
  transformHead({ pageData }) {
    const head = [...(pageData.frontmatter.head ?? [])]
    const url = `https://buffer121328.github.io/vibe-coding-and-agents/${pageData.relativePath?.replace(/index\.md$/, '').replace(/\.md$/, '')}`
    const title = pageData.title || 'Vibe Coding 与 AI Agent 全景知识库'
    // description 优先取 frontmatter（sync-docs 注入的正文摘要），否则退回站点简介
    const description = pageData.frontmatter.description || pageData.description || 'AI 辅助编程与 Agent 智能体全景教学知识库'
    head.push(['link', { rel: 'canonical', href: url }])
    head.push(['meta', { property: 'og:title', content: title }])
    head.push(['meta', { property: 'og:description', content: description }])
    head.push(['meta', { property: 'og:url', content: url }])
    return head
  },

  markdown: {
    math: true, // 支持 $..$ / $$..$$ 的 LaTeX 数学公式（VitePress 内置 markdown-it-mathjax3）
    config(md) {
      // 把行内文本与行内代码里的 {{ 和 }} 转义为 HTML 实体，避免 Vue 模板编译器
      // 把 Dify 模板变量（如 {{#sys.query#}}）误当作插值表达式导致构建失败
      const escapeMustache = (html: string) =>
        html.replace(/{{/g, '&#123;&#123;').replace(/}}/g, '&#125;&#125;')
      const codeInline = md.renderer.rules.code_inline!
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) =>
        escapeMustache(codeInline(tokens, idx, options, env, self))
      const text = md.renderer.rules.text!
      md.renderer.rules.text = (tokens, idx, options, env, self) =>
        escapeMustache(text(tokens, idx, options, env, self))
    },
  },

  themeConfig: {
    nav: [
      { text: '首页', link: '/' },
      // 带 items 不带 link：渲染为悬停下拉菜单，列出该分类下的各章节
      ...categories.map((c) => ({
        text: c.text,
        items: chapterDirsOf(c.prefixes).map(chapterNavItem),
      })),
      { text: 'GitHub', link: 'https://github.com/buffer121328/vibe-coding-and-agents' },
    ],
    sidebar: sidebar as any, // 对象形式（按路径前缀映射到分类侧边栏），类型声明未收录故断言
    outline: { label: '本页目录', level: [2, 3] },
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索', buttonAriaLabel: '搜索' },
          modal: {
            noResultsText: '未找到相关结果',
            resetButtonTitle: '清除查询',
            footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' },
          },
        },
      },
    },
    lastUpdated: { text: '最后更新' },
    docFooter: { prev: '上一篇', next: '下一篇' },
    footer: {
      message: '如需项目定制、简历优化可以私信我：<a href="mailto:buffer121328@163.com">buffer121328@163.com</a>',
    },
    darkModeSwitchLabel: '主题',
    lightModeSwitchTitle: '切换到浅色模式',
    darkModeSwitchTitle: '切换到深色模式',
    sidebarMenuLabel: '章节目录',
    returnToTopLabel: '返回顶部',
    notFound: {
      title: '页面不存在',
      quote: '你访问的页面不存在或已被移动。',
      linkLabel: '回到首页',
    },
  },
})
)
