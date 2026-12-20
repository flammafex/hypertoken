# System Overview

By default, each Engine has one game document. Containers and game-specific state share that document; optional peer sync carries Automerge changes between replicas. For local simulations and training, [memory matches](../api/game-api.md#choose-a-backend) keep the current position and random cursor in a private session.

```mermaid
flowchart TB
  Examples[examples / CLI / MCP / RL adapters] --> Match[defineGame match and player sessions]
  Match --> Lane[Shared dispatch and decision resolution]
  Lane --> Engine[DocumentGame and Engine]
  Engine --> Actions[Local actions and shared ActionRegistry]
  Actions --> Chronicle[core/Chronicle.ts\nAutomerge document]
  Lane --> MemoryMatch[GameRuntime memory store and optional record]
  Chronicle --> Containers[Token / Stack / Space / Source]
  Chronicle --> History[HistoryManager checkpoints]
  Chronicle --> Sync[sync manager]
  Sync --> Network[network transports and servers]
  Chronicle --> Storage[StorageAdapter implementations]
  Browser[core/browser] --> Examples
```

All seven reference games use `defineGame()`. A player session submits a
decision through the match's `game:play` dispatch on either backend.
In [authoritative rooms](../networking/authoritative-server.md#host-a-defined-game)
the server owns the game document and sends each connection its own projection.
