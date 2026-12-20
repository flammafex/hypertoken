# HyperToken Python package

Control turn-based HyperToken games from a Python process over WebSocket. The
`HyperTokenClient` needs NumPy and websocket-client. `HyperTokenAECEnv` also
needs Gymnasium or Gym to build its observation and action spaces. The
[Python bridge guide](../../docs/ai/python-bridge.md) covers installation,
the PettingZoo-style loop, the protocol and deployment.

From the repository root, activate a virtual environment, then start a bridge:

```bash
python -m pip install -e 'ai/python[gymnasium]'
npm run bridge -- --env blackjack --agents 2
```

In another shell with the same virtual environment, connect with
`HyperTokenAECEnv("ws://127.0.0.1:9999")`. Each connection gets its own
episode. Use `npm run bridge -- --help` for server options.

The bridge hosts Blackjack, Poker, Hanabi, Coup, Cuttle, and Liar's Dice. The
legacy `HyperTokenParallelEnv` wrapper batches turn-based moves; it does not
provide simultaneous stepping. The simultaneous Prisoner's Dilemma example runs
in TypeScript.

## Examples

- [`examples/train_sb3.py`](examples/train_sb3.py): Gymnasium Blackjack adapter and PPO demo. Install `ai/python[sb3]` and start the bridge with `--agents 1 --no-rate-limit` on trusted loopback.
- [`examples/train_pettingzoo.py`](examples/train_pettingzoo.py): PettingZoo-style multi-agent policy loop; start the bridge with `--agents 3`.
- [`examples/jupyter_demo.ipynb`](examples/jupyter_demo.ipynb): Interactive Blackjack notebook.

For policy export to ONNX, see the [ONNX export guide](../../docs/ai/onnx-export.md).
