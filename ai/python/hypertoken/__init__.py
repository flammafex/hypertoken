"""
HyperToken Python Bridge

A Python package for interacting with HyperToken game environments
via WebSocket, with a PettingZoo-style turn-based API.

Installation:
    python -m pip install -e 'ai/python[gymnasium]'

Quick Start:
    # Start the HyperToken server first:
    # npm run bridge -- --env blackjack --port 9999

    from hypertoken import HyperTokenEnv

    env = HyperTokenEnv("ws://localhost:9999")
    env.reset()

    for agent in env.agent_iter():
        obs, reward, term, trunc, info = env.last()
        if term or trunc:
            action = None
        else:
            action = next(i for i, legal in enumerate(env.action_mask(agent)) if legal)
        env.step(action)

    env.close()

For more examples, see the `examples/` directory.
"""

from .env import HyperTokenEnv, HyperTokenAECEnv, HyperTokenParallelEnv
from .client import HyperTokenClient
from .spaces import convert_space
from .export import (
    export_sb3_to_onnx,
    export_pytorch_to_onnx,
    verify_onnx,
    load_onnx_metadata,
    create_action_map_from_metadata,
)

__version__ = "0.1.0"
__all__ = [
    # Environments
    "HyperTokenEnv",
    "HyperTokenAECEnv",
    "HyperTokenParallelEnv",
    "HyperTokenClient",
    "convert_space",
    # Export utilities
    "export_sb3_to_onnx",
    "export_pytorch_to_onnx",
    "verify_onnx",
    "load_onnx_metadata",
    "create_action_map_from_metadata",
]
