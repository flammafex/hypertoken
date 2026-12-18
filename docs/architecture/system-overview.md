# System Overview

Each Engine has one game document. Containers and game-specific state share that document; optional peer sync carries Automerge changes between replicas.

```mermaid
flowchart TB
  Examples[examples / CLI / MCP / RL adapters] --> Match[defineGame match and player sessions]
  Match --> Engine[engine/Engine.ts]
  Engine --> Actions[engine/actions.ts\nTypeScript ActionRegistry]
  Actions --> Chronicle[core/Chronicle.ts\nAutomerge document]
  Chronicle --> Containers[Token / Stack / Space / Source]
  Chronicle --> History[HistoryManager checkpoints]
  Chronicle --> Sync[sync manager]
  Sync --> Network[network transports and servers]
  Chronicle --> Storage[StorageAdapter implementations]
  Browser[core/browser] --> Examples
```

All seven reference games use `defineGame()`. A player session submits a
decision through the match's `game:play` dispatch. The Engine commits the
result to the game document. In [authoritative rooms](../networking/authoritative-server.md#host-a-defined-game)
the server owns that document and sends each connection its own projection.
