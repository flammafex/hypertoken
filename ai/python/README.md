# HyperToken Python package

Control turn-based HyperToken games from a Python process over WebSocket. The low-level `HyperTokenClient` needs NumPy and websocket-client. The PettingZoo-style `HyperTokenAECEnv` additionally needs Gymnasium or Gym to construct observation and action spaces.

From the repository root, activate a virtual environment, then run:

```bash
python -m pip install -e 'ai/python[gymnasium]'
npm run bridge -- --env blackjack --agents 2
```

In another shell with the same virtual environment:

```python
from random import Random
from hypertoken import HyperTokenAECEnv

rng = Random(7)
with HyperTokenAECEnv("ws://127.0.0.1:9999") as env:
    env.reset(seed=42)
    for agent in env.agent_iter():
        obs, reward, terminated, truncated, info = env.last()
        legal = [i for i, enabled in enumerate(env.action_mask(agent)) if enabled]
        env.step(rng.choice(legal))
    terminal_rewards = {agent: env.last(agent=agent)[1] for agent in env.possible_agents}
    print(terminal_rewards)
```

The bridge hosts Blackjack, Poker, Hanabi, Coup, Cuttle, and Liar's Dice, one episode per connection. Use `npm run bridge -- --help` for options. `last()` consumes an agent's accrued reward; `rewards()` is the last step's reward map. The legacy `HyperTokenParallelEnv` wrapper batches turn-based moves; it does not provide simultaneous stepping.

## Examples

- [`examples/train_sb3.py`](examples/train_sb3.py): Gymnasium Blackjack adapter and PPO demo. Install `ai/python[sb3]` and start the bridge with `--agents 1 --no-rate-limit` on trusted loopback.
- [`examples/train_pettingzoo.py`](examples/train_pettingzoo.py): PettingZoo-style multi-agent policy loop; use `--agents 3`.
- [`examples/jupyter_demo.ipynb`](examples/jupyter_demo.ipynb): Interactive Blackjack notebook.

See the [Python bridge guide](../../docs/ai/python-bridge.md) for protocol and deployment, and the [ONNX export guide](../../docs/ai/onnx-export.md) for policy export.
