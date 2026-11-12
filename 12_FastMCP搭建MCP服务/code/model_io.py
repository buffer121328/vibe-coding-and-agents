"""第十二章的模型工厂：读本章自己的 ``.env``，返回配置好的 ChatOpenAI。

为什么单独写一个，而不是直接用第九章的 ``s01_model_io``：

- 第九章的工厂读第九章的 ``.env``，本章的示例再引用它，就变成"跨章节找配置"，
  换模型时要同时改两个地方；
- 本章只用到 Agent 演示里的一种能力（把 MCP 工具挂给模型），
  不需要第九章那套双模型容灾回退，没必要背过来。

所以本章的约定是：``.env`` 和本文件都放在章级 ``code/`` 目录，
两个实战项目通过 ``sys.path`` 找到这里。python-dotenv 从本文件所在目录逐级向上找
``.env``，命中的就是章级 ``code/.env``。

环境变量读取顺序（MiniMax 优先，OpenAI 兼容端点兜底）：

======================== ====================================================
变量                     作用
======================== ====================================================
``MINIMAX_API_KEY``      MiniMax M Plan 密钥（``sk-cp-`` 开头）
``MINIMAX_BASE_URL``     MiniMax OpenAI 兼容端点，默认 ``https://api.minimaxi.com/v1``
``MINIMAX_MODEL``        模型名，默认 ``MiniMax-M3.1-Flash``
``MODEL_TIMEOUT_SECONDS`` 单次请求超时秒数，默认 ``120``
``OPENAI_API_KEY``       兜底：其他 OpenAI 兼容 Provider 的密钥
``OPENAI_API_BASE``      兜底：其他 OpenAI 兼容 Provider 的端点
``MODEL_NAME``           兜底：模型名
======================== ====================================================

用法::

    from model_io import get_chat_model

    agent = create_agent(model=get_chat_model(), tools=tools)
"""

from __future__ import annotations

import os

from dotenv import load_dotenv

# .env 放在本文件同级的章级 code/ 目录里。
# python-dotenv 从调用方文件所在目录逐级向上查找，这里就是章级配置。
load_dotenv()

DEFAULT_MINIMAX_BASE_URL = "https://api.minimaxi.com/v1"
DEFAULT_MODEL = "MiniMax-M3.1-Flash"
DEFAULT_TIMEOUT_SECONDS = 120.0


def get_chat_model(temperature: float | None = None):
    """返回一个绑定 MiniMax 的 ChatOpenAI 实例。

    参数
    ----
    temperature:
        留空（默认）就不发送该参数。MiniMax 的兼容接口固定使用 ``temperature=1``，
        传什么都不生效，所以这里默认不发，省得被服务端按非法区间拒掉。

    返回
    ----
    ``langchain_openai.ChatOpenAI`` 实例，可直接传给 ``langchain.agents.create_agent``。
    """
    from langchain_openai import ChatOpenAI

    api_key = os.getenv("MINIMAX_API_KEY", "") or os.getenv("OPENAI_API_KEY", "")
    base_url = (
        os.getenv("MINIMAX_BASE_URL", "")
        or os.getenv("OPENAI_API_BASE", "")
        or DEFAULT_MINIMAX_BASE_URL
    )
    model = os.getenv("MINIMAX_MODEL", "") or os.getenv("MODEL_NAME", "") or DEFAULT_MODEL
    timeout = float(os.getenv("MODEL_TIMEOUT_SECONDS", str(DEFAULT_TIMEOUT_SECONDS)))

    if not api_key:
        raise RuntimeError(
            "没读到模型密钥。复制 code/.env.example 为 code/.env，填入 MINIMAX_API_KEY 后重试。"
        )

    kwargs = {
        "model": model,
        "api_key": api_key,
        "base_url": base_url,
        "streaming": True,
        "timeout": timeout,
        "max_retries": 0,  # 超时不重试，超时即失败，避免 Agent 悄悄等很久
    }
    if temperature is not None:
        kwargs["temperature"] = temperature

    return ChatOpenAI(**kwargs)


def describe_model_config() -> str:
    """只报告配置情况，不打印密钥内容（防止密钥进日志）。"""
    api_key = os.getenv("MINIMAX_API_KEY", "") or os.getenv("OPENAI_API_KEY", "")
    base_url = (
        os.getenv("MINIMAX_BASE_URL", "")
        or os.getenv("OPENAI_API_BASE", "")
        or DEFAULT_MINIMAX_BASE_URL
    )
    model = os.getenv("MINIMAX_MODEL", "") or os.getenv("MODEL_NAME", "") or DEFAULT_MODEL
    return f"模型：{model}\n端点：{base_url}\n密钥：{'已配置' if api_key else '未配置'}"
