# 12.12 Apps：生成式 UI 与自定义 HTML

交互式 Prefab 适合固定组件；生成式 UI 让模型现场写界面；自定义 HTML 则把控制权交给你自己的 JavaScript、地图、3D 或视频框架。三条路线的差别集中在两点：界面代码由谁写出来，以及这段代码在什么环境里执行。

官方页面：[生成式 UI](https://gofastmcp.com/apps/generative)、[自定义 HTML 应用](https://gofastmcp.com/apps/low-level)、[MCP Apps 扩展](https://modelcontextprotocol.io/docs/extensions/apps)。

## 学完这一节，你应该能够

- 判断固定 Prefab、生成式 UI 和自定义 HTML 各适合什么需求。
- 找到工具与 `ui://` 资源之间的关联。
- 解释沙箱、CSP 白名单和服务端授权分别限制什么。
- 说清一条工具结果从服务端到界面之间经过了哪几层。

## 1. 生成式 UI

生成式 UI provider 会注册：

- generate_prefab_ui：接收 Prefab Python 代码并渲染；
- search_prefab_components：让模型查可用组件；
- 流式 ui:// 资源：模型写代码时逐步显示结果。

这三项配套使用：模型先查清沙箱里有哪些 Prefab 组件可用，再据此写出代码交给 generate_prefab_ui 渲染；流式 ui:// 资源让界面在代码生成过程中就出现内容，不必等整段代码完成。

启用：

~~~python
from fastmcp import FastMCP
from fastmcp.apps.generative import GenerativeUI

mcp = FastMCP("Prefab Studio")
mcp.add_provider(GenerativeUI())
~~~

模型可以根据当前数据生成图表、卡片和布局：

~~~python
result = await generate_prefab_ui(
    code="...",
    data={
        "sales_data": [
            {"month": "Jan", "revenue": 42000},
            {"month": "Feb", "revenue": 51000},
        ]
    },
)
~~~

数据字典中的键会成为沙盒里的全局变量。生成的代码可以直接按 `sales_data` 这个名字取到上面那份数据。生成式 UI 不是让模型直接运行任意服务器 Python；代码会在 Pyodide / Deno 约束的沙盒里执行，只能使用允许的标准库和 Prefab 组件。

### 1.1 生成式 UI 的边界

沙箱默认不能使用 requests、pandas、numpy 或任意本地文件。生产环境还要：

- 限制代码大小和执行时间；
- 不把 secret 注入全局变量；
- 对最终代码做服务端校验；
- 记录生成失败和组件版本；
- 对不支持 Apps 的宿主返回纯文本降级。

这几条针对的风险各不相同。限制代码大小和执行时间，针对的是运行成本。secret 不注入全局变量，针对的是数据泄漏：凭据一旦进了数据字典，就等于交给了模型刚写出的代码。服务端校验针对沙箱的局限：沙箱限制了代码能做什么，却不代表代码可信。

## 2. 自定义 HTML App 的结构

自定义 MCP App 由两部分组成：

1. 一个执行工作、返回数据的 Tool；
2. 一个 ui:// Resource，里面放 HTML、CSS 和 JavaScript。

Tool 使用 AppConfig 指向 UI 资源：

~~~python
import json
from fastmcp import FastMCP
from fastmcp.apps import AppConfig

mcp = FastMCP("HTML App")

@mcp.tool(app=AppConfig(resource_uri="ui://chart/view.html"))
def make_chart(values: list[float]) -> str:
    return json.dumps({"values": values})

@mcp.resource("ui://chart/view.html")
def chart_view() -> str:
    return "<html><body><div id='app'></div></body></html>"
~~~

两部分靠同一个 `ui://chart/view.html` 串起来：Tool 的 AppConfig 里写着这个地址，Resource 也注册在这个地址上，两处必须完全一致，差一个字符，宿主就找不到对应的界面资源。

宿主会在沙盒 iframe 中加载资源，把工具结果通过 postMessage 推给页面。页面也可以通过 MCP Apps SDK 调用服务端工具，也就是说它能主动发起新的调用。

## 3. JavaScript 通信

页面使用官方 ext-apps SDK。下面的 0.4.0 单文件构建写法与 FastMCP 官方文档当前示例一致；注意 npm 上的 `@modelcontextprotocol/ext-apps` 已经发布到 2.x，升级时不能只改 URL 里的版本号，必须按 SDK 仓库的安装说明引入新的 peer 依赖（`@modelcontextprotocol/client` 等）：

~~~html
<script type="module">
  import { App } from "https://unpkg.com/@modelcontextprotocol/ext-apps@0.4.0/app-with-deps";

  const app = new App({ name: "Chart", version: "1.0.0" });

  app.ontoolresult = ({ content }) => {
    const text = content?.find(item => item.type === "text");
    if (text) {
      document.getElementById("app").textContent = text.text;
    }
  };

  async function refresh() {
    await app.callServerTool({
      name: "make_chart",
      arguments: { values: [1, 2, 3] },
    });
  }

  await app.connect();
</script>
~~~

关键 API：

| API | 用途 |
| :--- | :--- |
| app.ontoolresult | 接收宿主推送的工具结果 |
| app.callServerTool | 从 UI 调用服务端工具 |
| app.getHostContext | 读取宿主上下文 |
| app.onhostcontextchanged | 响应宿主尺寸和安全区域变化 |
| app.connect | 建立通信 |

这些 API 可以分成三类看。app.connect 建立通信，必须先调用它。app.ontoolresult 是把数据变成界面的主要入口。app.callServerTool 让页面反向发起调用，name 对应服务端工具名。app.getHostContext 与 app.onhostcontextchanged 处理宿主上下文和尺寸变化。

## 4. AppConfig

AppConfig 可以设置：

| 字段 | 用途 |
| :--- | :--- |
| resource_uri | 工具对应的 ui:// 资源 |
| visibility | model、app 或两者 |
| csp | 外部脚本、接口、图片和 iframe 白名单 |
| permissions | 相机、剪贴板等浏览器权限 |
| domain | 稳定的沙盒源 |
| prefers_border | 是否建议宿主显示边框 |

这些字段可以分成三组。resource_uri 把工具和界面资源绑定起来，visibility 决定资源在模型目录和 app 目录里是否可见，domain 指定沙盒来源地址，prefers_border 只是建议。csp 和 permissions 属于运行期约束：前者列出允许加载的外部域名，后者申请浏览器权限。

工具只给 UI 调用时：

~~~python
from fastmcp.apps import AppConfig

@mcp.tool(
    app=AppConfig(
        resource_uri="ui://chart/view.html",
        visibility=["app"],
    )
)
def refresh_data() -> dict:
    return {"status": "ok"}
~~~

visibility 只是目录层可见性，不是后端授权。目录层隐藏解决的是“能不能被看见”，后端授权解决的是“能不能真的执行”：把工具设为只对 app 可见，调用方若直接发起调用，服务端不会因为它没出现在目录里就自动拒绝。
## 5. Content Security Policy

默认 CSP 是拒绝外部网络。需要加载 CDN、调用 API 或嵌入 iframe 时显式声明域名：

~~~python
from fastmcp.apps import AppConfig, ResourceCSP

@mcp.resource(
    "ui://chart/view.html",
    app=AppConfig(
        csp=ResourceCSP(
            resource_domains=["https://unpkg.com"],
            connect_domains=["https://api.example.com"],
            frame_domains=["https://maps.example.com"],
        )
    ),
)
def view() -> str:
    return "<html>...</html>"
~~~

CSP 设计原则：

- 只允许真实需要的域名；
- 不使用通配符替代白名单；
- 外部数据通过 HTTPS；
- 页面仍要防 XSS 和注入；
- 宿主不授予某项权限时要能降级。

白名单是逐项授权：每多写一个域名，就多一条外部内容可以进入页面的路径，用通配符替代白名单，上面这条就失去意义。外部数据走 HTTPS，是为了避免传输过程被中间人改写。

## 6. 普通 Prefab、生成式 UI、HTML 怎么选

| 需求 | 选择 |
| :--- | :--- |
| 固定图表、表格、表单 | 交互式 Prefab |
| UI 需要调用多个后端工具 | FastMCPApp |
| UI 由当前数据和请求决定 | GenerativeUI |
| 地图、3D、视频、自有前端框架 | Custom HTML |
| 强审批和安全边界 | 服务端授权 + UI 只是展示 |

判断时先问两个问题：界面代码由谁维护，服务端要不要保留决策权，代码长期固定就用交互式 Prefab，要随请求变化就交给生成式 UI。界面后面连着审批、扣费这类不可逆操作时，让服务端授权做最终判断。

## 最小实验：做完就能核对
复用本节“自定义 HTML App 的结构”中的完整 Python 示例，保存为本章 `code/lab12_html.py`，然后在 `code` 目录运行：

```bash
uv run fastmcp inspect lab12_html.py --format mcp
uv run fastmcp call lab12_html.py make_chart values='[1,2,3]'
```

**预期结果**：目录中 `make_chart` 关联 `ui://chart/view.html`；调用返回包含 `[1.0, 2.0, 3.0]` 的 JSON 文本。此处 HTML 只有空容器，实验验证工具数据和 UI 资源关联；要显示真实图表，还需加入本节通信代码、图表渲染及对应 CSP，并在支持 Apps 的宿主里验证。这一步确认的是“工具和界面资源接上了”，不涉及浏览器里的渲染效果。

### 三档练习与答案要点

1. **跟做**：修改 `ui://` 路径，同时修改工具配置。答案要点：两处资源地址必须一致。
2. **理解**：CSP 允许一个域名就代表拥有业务权限吗？答案要点：网络白名单不等于用户授权，两者分别验证。
3. **挑战**：按 JavaScript 通信示例显示工具结果，并处理宿主拒绝网络访问。答案要点：文本用 `textContent`；列出确实需要的域名；被拒绝时提示错误，不扩大成任意域名。

**本节验收**：先提交目录和调用结果，再明确宿主通信、可视渲染和安全策略哪些已经实测。

## 官方页面

- [应用概览](https://gofastmcp.com/apps/overview)
- [生成式 UI](https://gofastmcp.com/apps/generative)
- [自定义 HTML 应用](https://gofastmcp.com/apps/low-level)
- [Apps 架构](https://gofastmcp.com/apps/architecture)
- [MCP Apps 官方扩展](https://modelcontextprotocol.org/docs/extensions/apps)
- [ext-apps JavaScript SDK](https://github.com/modelcontextprotocol/ext-apps)
