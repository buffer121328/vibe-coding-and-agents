"""后台任务和进度报告示例。

需要安装 fastmcp[tasks]；TasksExtension 负责真正执行后台任务，
缺少它时带 task= 的工具会在服务启动时报错。
"""

import asyncio

from fastmcp import Context, FastMCP
from fastmcp.utilities.tasks import TaskConfig
from fastmcp_tasks import TasksExtension

mcp = FastMCP("Task Demo")
mcp.add_extension(TasksExtension())


@mcp.tool(task=TaskConfig(mode="optional"))
async def build_report(seconds: int, ctx: Context) -> str:
    """执行一个可以被请求为后台任务的慢操作。"""
    seconds = max(1, min(seconds, 30))
    for index in range(seconds):
        await asyncio.sleep(1)
        await ctx.report_progress(
            progress=index + 1,
            total=seconds,
            message="working",
        )
    return "report ready"


@mcp.tool(task=TaskConfig(mode="required"))
async def long_job() -> str:
    """只能以后台任务执行。"""
    await asyncio.sleep(2)
    return "long job done"


if __name__ == "__main__":
    mcp.run(transport="http")
