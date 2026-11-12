# 第十三章实战项目代码

本目录包含两个从 GitHub 拉取的实战项目源码快照，作为第十三章的配套阅读材料。它们保留各自的 `README.md` 和构建文件；目录里的源码只用于学习和本地实验。

| 项目 | 方向 | 上游仓库 | 本地导读 |
| :--- | :--- | :--- | :--- |
| `pi-review` | Pi Extension：代码审查命令 | [earendil-works/pi-review](https://github.com/earendil-works/pi-review) | [项目导读](pi-review/项目导读.md) |
| `mini-agent` | Python 版极简 Pi 核心：while-True 循环 + 四个工具 | [jimmyzhouj/mini-agent](https://github.com/jimmyzhouj/mini-agent) | [项目导读](mini-agent/项目导读.md) |

## 如何更新源码快照

本目录不是 Git 子模块。需要更新时，在项目根目录执行：

```bash
rm -rf 13_PiAgent实战/projects/pi-review 13_PiAgent实战/projects/mini-agent
git clone --depth 1 https://github.com/earendil-works/pi-review.git 13_PiAgent实战/projects/pi-review
git clone --depth 1 https://github.com/jimmyzhouj/mini-agent.git 13_PiAgent实战/projects/mini-agent
rm -rf 13_PiAgent实战/projects/pi-review/.git 13_PiAgent实战/projects/mini-agent/.git
```

更新后请重新阅读上游 `README.md`。`pi-review` 是 TypeScript 扩展，需要 Node.js 和 Pi；`mini-agent` 是 Python 项目，需要 Python 3.11+，只依赖 `anthropic` 和 `pydantic`。注意：`mini-agent` 上游目前没有 LICENSE 文件，仅适合学习阅读，复用代码前先联系作者；`pi-review` 为 MIT。能否直接跑起来以各家上游最新说明为准。
