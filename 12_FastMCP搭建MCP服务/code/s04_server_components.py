"""Tools、Resources、Prompts 和 Context 的组合示例。

对应章节 12.4：同一个服务端里放三类组件，
并演示 FastMCP 如何从类型注解和 docstring 生成目录与 Schema。
"""

from datetime import date
from enum import Enum

from fastmcp import Context, FastMCP
from pydantic import BaseModel, Field

mcp = FastMCP("Component Demo", instructions="先列目录，再按需调用组件。")


class Priority(str, Enum):
    low = "low"
    high = "high"


class Ticket(BaseModel):
    """工具的输入合同：字段说明会进入模型看到的 Schema。"""

    title: str = Field(min_length=1, description="工单标题")
    priority: Priority = Priority.low
    due: date | None = None


@mcp.tool
def create_ticket(ticket: Ticket) -> dict:
    """创建一个工单并返回规范化后的数据。"""
    return ticket.model_dump(mode="json")


@mcp.tool
async def inspect_request(ctx: Context) -> dict:
    """展示当前请求的可观测信息。"""
    # ctx 由 FastMCP 自动注入，不会出现在工具对外的输入 Schema 里。
    await ctx.info("正在读取请求信息")
    return {
        "request_id": ctx.request_id,
        "client_id": ctx.client_id,
    }


@mcp.resource("data://config", mime_type="application/json")
def config() -> dict:
    """读取静态配置。"""
    return {"name": "component-demo", "version": "1.0"}


@mcp.resource("data://users/{user_id}/profile")
def profile(user_id: str) -> dict:
    """按用户 id 读取资料。"""
    # 大括号里的 user_id 从 URI 模板提取；FastMCP 4 默认会拦截路径穿越。
    return {"id": user_id, "display_name": "user-" + user_id}


@mcp.prompt
def review_code(language: str, code: str) -> str:
    """生成代码审查提示词。"""
    return "请以 " + language + " 专家的身份审查：\n\n" + code


if __name__ == "__main__":
    mcp.run()
