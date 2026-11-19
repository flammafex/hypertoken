# OpenSpiel and PettingZoo

[OpenSpiel](https://github.com/google-deepmind/open_spiel) provides games and algorithms for research in multi-agent reinforcement learning and game theory. It is a better starting point when you need its existing benchmarks, algorithm implementations, or game analysis tools.

[PettingZoo](https://pettingzoo.farama.org/) provides standard Python multi-agent environment APIs and a collection of environments. Use native PettingZoo environments when your trainer expects the full Python API and environment checks.

HyperToken is for TypeScript game logic that can also sit behind a terminal or browser UI. Its interfaces use Gym- and PettingZoo-style observations, actions, and rewards. The [Python bridge](../ai/python-bridge.md) provides an AEC-style wrapper, not a PettingZoo subclass; some training libraries need an adapter. The separate simultaneous Prisoner’s Dilemma example runs directly in TypeScript. HyperToken does not provide a catalogue of research algorithms.
