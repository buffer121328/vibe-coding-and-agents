# 12.11 Apps：交互式工具

普通 Tool 返回 JSON，交互式 App 返回可以在对话里直接看的界面：用户可以搜索、排序、填写表单、点击按钮，界面还可以把动作回传给服务端。区别不在数据本身，而在服务端交出去的是一份数据，还是一份"可以被宿主渲染成界面"的描述。

FastMCP Apps 目前基于 Prefab UI；Prefab 仍在快速迭代，部署时应该在自己的项目中固定 prefab-ui 版本。固定版本是为了让不同环境里的渲染结果一致。

官方页面：[应用概览](https://gofastmcp.com/apps/overview)、[交互式工具](https://gofastmcp.com/apps/prefab)、[FastMCPApp](https://gofastmcp.com/apps/fastmcp-app)、[Apps 开发](https://gofastmcp.com/apps/development)。

## 学完这一节，你应该能够

- 区分业务结果、组件树与宿主渲染三个环节。
- 解释客户端 state 为什么不能作为服务端授权依据。
- 验证界面参数变化与结果变化是否一致。

## 1. 最小 App

安装：

    pip install "fastmcp[apps]==4.1.6"

最小卡片：

~~~python
from fastmcp import FastMCP
from prefab_ui.app import PrefabApp
from prefab_ui.components import Badge, Column, Heading, Row, Text

mcp = FastMCP("Greeting App")

@mcp.tool(app=True)
def greet(name: str) -> PrefabApp:
    """用卡片问候用户。"""
    with Column(gap=4, css_class="p-6") as view:
        Heading("Hello, " + name)
        with Row(gap=2, align="center"):
            Text("Status")
            Badge("Greeted", variant="success")
    return PrefabApp(view=view)
~~~

工具的输入没有变，仍然是 `name`，变的是返回类型：从字符串换成了 `PrefabApp`。`Column` 是纵向布局容器，`gap` 控制子元素间距；`Row` 横向排列，`Heading` 是标题，`Text` 是文本，`Badge` 是状态徽章。`with Column(...) as view` 先创建容器再进入上下文，退出时容器组装完毕，`view` 就是交给 `PrefabApp` 的根节点。

预览：

    fastmcp dev apps s03_app_server.py

工具的输入仍然是 name；app=True 只是告诉宿主结果可以按 App 协议渲染。

## 2. 常用组件

Prefab 提供表格、图表、卡片、表单、按钮、状态徽章、进度条等组件。最值得先掌握：

| 组件 | 导入位置 | 解决什么问题 |
| :--- | :--- | :--- |
| Column、Row、Heading、Text、Badge | prefab_ui.components | 布局、标题、文本和状态 |
| DataTable、Form、Input、Select、Textarea、Button、Separator、If、ForEach | prefab_ui.components | 表格、表单、操作和条件渲染 |
| BarChart、LineChart、AreaChart、PieChart、RadarChart、RadialChart | prefab_ui.components.charts | 图表，配合 ChartSeries 描述数据列 |

数据表示例：

~~~python
from prefab_ui.components import DataTable, DataTableColumn

@mcp.tool(app=True)
def team_directory() -> DataTable:
    rows = [
        {"name": "Alice", "role": "Engineer"},
        {"name": "Bob", "role": "Designer"},
    ]
    return DataTable(
        columns=[
            DataTableColumn(key="name", header="Name", sortable=True),
            DataTableColumn(key="role", header="Role", sortable=True),
        ],
        rows=rows,
        search=True,
    )
~~~

`DataTableColumn` 的 `key` 对应 rows 里每个字典的字段名，`header` 是表头文字，`sortable=True` 打开该列排序；`search=True` 给表格加上搜索框。

图表使用数据行和 series 描述字段；注意图表类在 `prefab_ui.components.charts` 子模块里：

~~~python
from prefab_ui.components.charts import BarChart, ChartSeries

@mcp.tool(app=True)
def quarterly_revenue() -> BarChart:
    """用柱状图展示季度营收与成本。"""
    data = [
        {"quarter": "Q1", "revenue": 42000, "costs": 28000},
        {"quarter": "Q2", "revenue": 51000, "costs": 31000},
    ]
    return BarChart(
        data=data,
        series=[
            ChartSeries(data_key="revenue", label="营收"),
            ChartSeries(data_key="costs", label="成本"),
        ],
        x_axis="quarter",
        show_legend=True,
    )
~~~

`data` 是数据行，每行一个字典；`series` 里的每个 `ChartSeries` 指定用哪个字段（`data_key`）和图例里显示的名字（`label`）；`x_axis` 指定横轴取哪个字段。

返回图表前先把单位、时区、空值和排序处理好。

## 3. 响应式 state

PrefabApp 可以携带客户端 state。组件通过 Rx 读取 state，输入组件会写回 state：

~~~python
from prefab_ui.app import PrefabApp
from prefab_ui.components import Column, Select, SelectOption, Text
from prefab_ui.rx import Rx

@mcp.tool(app=True)
def region_label() -> PrefabApp:
    with PrefabApp(state={"region": "north"}) as app:
        with Column(gap=3) as view:
            with Select(name="region"):
                SelectOption("North", value="north")
                SelectOption("South", value="south")
            Text(Rx("region"))
    return app
~~~

`PrefabApp(state={"region": "north"})` 带上初始状态；`Select` 下的每个 `SelectOption` 有显示文字和实际取值；`Text(Rx("region"))` 订阅 state 里名为 region 的字段，值变了文本跟着变。用户在下拉框里换一项，输入组件就把新值写回 state，界面在浏览器内完成更新，没有经过服务端。

客户端状态适合筛选、展开、加载中和临时输入；不能把它当成服务端真相。真正保存数据必须调用后端 Tool。state 由客户端持有、也由客户端修改，服务端不能拿它做授权判断。

## 4. FastMCPApp：把 UI 和后端工具接起来

普通 app=True 工具里的 CallTool 用字符串名称调用后端，服务端组合或命名空间变化时容易失效。FastMCPApp 提供两个入口：

- app.ui：模型可见的 UI 入口；
- app.tool：默认只给 UI 使用的后端工具。

模型看到的是 `app.ui` 那个入口，`app.tool` 注册的后端工具默认不出现在模型可直接调用的目录里。

~~~python
from fastmcp import FastMCP, FastMCPApp
from prefab_ui.actions import SetState, ShowToast
from prefab_ui.actions.mcp import CallTool
from prefab_ui.app import PrefabApp
from prefab_ui.components import Button, Column, Form, Heading, Input
from prefab_ui.rx import RESULT

app = FastMCPApp("Notes")
notes: list[dict] = []

@app.tool()
def add_note(title: str, body: str) -> list[dict]:
    notes.append({"title": title, "body": body})
    return list(notes)

@app.ui()
def notes_app() -> PrefabApp:
    with Column(gap=4, css_class="p-6") as view:
        Heading("Notes")
        with Form(
            on_submit=CallTool(
                add_note,
                on_success=[
                    SetState("notes", RESULT),
                    ShowToast("已保存", variant="success"),
                ],
            )
        ):
            Input(name="title", required=True)
            Input(name="body", required=True)
            Button("Save")
    return PrefabApp(view=view, state={"notes": list(notes)})

mcp = FastMCP("Notes Server", providers=[app])
~~~

`Form` 的 `on_submit` 绑定了 `CallTool`：提交时，表单里各个 `Input` 的 name 对应参数名，值一起发给后端工具。`SetState("notes", RESULT)` 用这次调用的返回值更新 state，`RESULT` 就是工具结果的占位符；`ShowToast` 弹一条提示。

使用函数引用而不是字符串，可以让 UI 在服务端挂载、加命名空间后仍然找到后端工具。字符串只保存名字，服务端改名之后就失效。

## 5. CallTool 和动作

CallTool 负责 UI 到服务端的往返；SetState、ToggleState、AppendState 和 ShowToast 等动作可以在浏览器内立即运行。前一类要经过一次服务端往返，后一类只改本地状态；能用本地动作解决的，就不要走 CallTool。

~~~python
CallTool(
    "save_contact",
    on_success=[
        SetState("contacts", RESULT),
        ShowToast("保存成功", variant="success"),
    ],
    on_error=ShowToast("保存失败", variant="error"),
)
~~~

按钮的加载状态可以用 state 禁用并显示 Saving 文案。服务端操作可能失败，所以成功和失败都要恢复 loading 状态。

## 6. 表单和 Pydantic

结构化输入优先使用 Pydantic：

~~~python
from typing import Literal
from pydantic import BaseModel, Field

class BugReport(BaseModel):
    title: str = Field(title="Bug Title", min_length=1)
    severity: Literal["low", "medium", "high"] = "medium"
    description: str = Field(title="Description")

@mcp.tool(app=True)
def report_bug(data: BugReport) -> str:
    return "created: " + data.title
~~~

`Field(title=...)` 给出界面上的标签，`min_length` 这类约束由模型带着走；`Literal` 限定取值范围。

FastMCPApp 的 Form.from_model 或 Apps 的 FormInput Provider 可以根据模型生成字段和校验。这样浏览器、服务端和 Tool Schema 使用同一份输入合同。

## 7. 内置 Providers

Apps 还提供可以挂载到服务端的现成能力：

| Provider | 用途 |
| :--- | :--- |
| Approval | 人在回路的批准 / 拒绝卡片 |
| Choice | 用按钮让用户选择选项 |
| FileUpload | 拖放上传并让模型读取文件 |
| FormInput | 从 Pydantic 模型生成并校验表单 |

四个 Provider 把一类交互做成了现成组件：批准卡片、选择按钮、上传区、由模型生成的表单，挂上去就能用；但它们自带的约束也要一起看。

示例：

~~~python
from fastmcp.apps.approval import Approval
from fastmcp.apps.choice import Choice
from fastmcp.apps.file_upload import FileUpload
from fastmcp.apps.form import FormInput

mcp.add_provider(Approval())
mcp.add_provider(Choice())
mcp.add_provider(FileUpload(max_file_size=10 * 1024 * 1024))
mcp.add_provider(FormInput(model=BugReport))
~~~

Approval 和 Choice 默认是提示性交互，不等于强制安全边界。真正的删除、付款、部署权限仍要在服务端工具里检查。

文件上传要按会话或用户隔离；无状态 HTTP 下不能只依赖临时 session id，应使用认证用户或租户作为稳定作用域，并限制大小、类型、存储时长和病毒扫描。

## 8. UI 设计和安全

- UI 是用户体验层，授权仍放在服务端；
- 不把 secret 放进 state 或组件属性；
- 不把用户输入拼进 HTML 或脚本；
- 外部 iframe、图片和脚本要配置 CSP；
- 预览和执行拆成两个动作；
- 对高风险操作提供服务端二次确认和幂等键。

## 9. 预览和调试

    fastmcp dev apps s03_app_server.py
    fastmcp dev apps s03_app_server.py --mcp-port 9000 --dev-port 9090

开发 UI 会根据工具 Schema 生成输入表单，保存文件后自动重载。没有完整 MCP Host 时，这条命令是最快的反馈环。

## 最小实验：做完就能核对

在本章 `code` 目录运行：

```bash
uv sync --extra apps
uv run fastmcp dev apps s03_app_server.py
```

**预期结果**：在命令提示的开发预览地址选择 `greet`，填写 `Ada` 后看到问候卡片；改为 `Grace`，标题随参数改变。界面端口以命令输出为准。开发预览验证组件能渲染，目标宿主是否支持同样的 Apps 能力仍需实测。

标题随参数改变，说明参数确实进了工具函数，而不是卡片里写死的文字。

### 三档练习与答案要点

1. **跟做**：把状态徽章改成中文。答案要点：只改变展示文案，工具输入仍然是 `name`。
2. **理解**：按钮变灰就能阻止越权操作吗？答案要点：客户端状态可变，服务端必须独立验证权限。
3. **挑战**：为一项查询增加加载中、成功和失败三个界面状态，并提供纯文本结果。答案要点：异常时也恢复加载状态；不支持 UI 的使用方仍能读懂业务结果。

**本节验收**：提交两组参数的预览截图或现场演示，并标注展示状态和服务端事实各自存在哪里。

## 官方页面

- [应用概览](https://gofastmcp.com/apps/overview)
- [Apps 快速开始](https://gofastmcp.com/apps/quickstart)
- [交互式工具](https://gofastmcp.com/apps/prefab)
- [FastMCPApp](https://gofastmcp.com/apps/fastmcp-app)
- [审批](https://gofastmcp.com/apps/providers/approval)
- [选择](https://gofastmcp.com/apps/providers/choice)
- [文件上传](https://gofastmcp.com/apps/providers/file-upload)
- [表单输入](https://gofastmcp.com/apps/providers/form)
- [开发](https://gofastmcp.com/apps/development)
- [示例](https://gofastmcp.com/apps/examples)
