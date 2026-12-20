# How HyperToken works

Most games end up with their rules copied into a terminal UI, a web UI, a bot
and a test harness, and the copies drift apart. HyperToken keeps the rules in
one place. A person, a language model and a trained policy all play the same
game, and you can replay any match to check what happened.

HyperToken is a framework for defining, executing, simulating and verifying
games that humans and artificial intelligence can play using the same rules.
Define the game once. Change who plays it, where it runs, and how it is
observed without changing what the game means.

This page explains the ideas behind that, in the order they build on each
other. Each section links to a tutorial for the code and to the
[Game API](../api/game-api.md) for exact signatures.

## 1. A game is a definition

`defineGame()` turns a plain object into a reusable, executable rulebook.
The definition says how a game starts, which moves exist, when a move is
legal, what it changes and what must follow automatically. It holds no game
in progress.

Each call to `game.create()` starts a **match**: one independent game with
its own **position**. A position is plain JSON data that describes the whole
game at one moment, including hidden cards and deck order. In code it is
called `state`. Because it is plain data, HyperToken can copy, compare, save
and send it.

The definition is the only place the rules live. A terminal, a browser, a
language model and a trained policy all submit moves to the same definition.
None of them needs its own copy of the rules.

Start with the [quick start](../quick-start.md), then
[define and play](../examples/custom-game.md#define-and-play) a typed game.

## 2. Moves become decisions

A **move** is a command: a name and an optional JSON payload, such as
`{ type: "take", payload: { count: 2 } }`. When a player submits a move,
HyperToken handles it in the same order every time. Each step can stop it:

```mermaid
flowchart LR
  Submit[Player submits a move] --> Check[Check the player and menu]
  Check --> Validate[validate]
  Validate --> Apply[apply returns the next position]
  Apply --> Rules[Rules settle on the staged position]
  Rules --> Commit[Commit position, randomness and record together]
```

You write `validate` and `apply` for each move. `validate` (optional) says
whether the move is legal; `apply` builds the next position. Neither edits
the position in place: they receive frozen data and return a complete new
position. The menu check, described in the next section, applies to games
that define player views.

**Rules** express required consequences, such as scoring or ending a round.
In this guide a rule means one of these automatic steps, not the game's
rules as a whole. Rules run on the staged position until none of them fires,
before anything is published.

An **accepted** move is committed as one unit: the new position, the random
stream's progress and any record entry. A **rejected** move was illegal,
arrived after the position changed, or arrived while another move on the
match was still resolving; it changes nothing. A **failed** move hit an
unexpected error. It never commits part of a move, and its result reports
whether anything else changed the document while it ran.

Every accepted move counts as one **decision**, even one that leaves the
position unchanged, so a record lists every accepted move in order. Read
[how a move resolves](../examples/custom-game.md#how-a-move-resolves)
and [how to handle the result](../examples/custom-game.md#handle-the-result).

## 3. Players see their own view

A card game needs hidden hands. This is how HyperToken keeps them hidden.

The **host** is the program that creates the match. It holds everything: the
full position, the seed, diagnostics, records and saves. A **player** (or
**seat**) is a participant identified by an ID such as `"Ada"`. Players
should see only what the rules allow.

The definition's `observations` describe each player's perspective:

| Callback | Answers |
| --- | --- |
| `players` | Who belongs to this match? |
| `status` | Who can act now, or who won? |
| `view` | What can this player see? |
| `legalMoves` | Which complete moves can this player choose? |

In a card game, `view` might return your own hand and only the number of
cards your opponent holds, and `legalMoves` might return "play the 7 of
clubs" and "draw". Together these form a player's **observation**: a frozen
view, a status and an ordered **menu** of legal moves. The menu is finite and
complete, so a person can pick a button, a model can pick a numbered choice
and a policy can pick a masked action slot.

`match.forPlayer(id)` gives a UI or bot a **player session** bound to one
seat. A player session can observe and play, but it can't read the position
or choose a different seat. A refused move returns a status and code,
without the host's diagnostics.

Sometimes even the list of who may act gives a secret away. In Cuttle only a
player holding a Nine can answer a Royal, so showing everyone who may respond
would reveal who holds one. Set `privateTurns` and each player sees only
whether they themselves can act.

Privacy depends on what your status, `view` and menu return, so test it by
comparing what a player receives after different hidden choices. See
[player observations](../examples/custom-game.md#player-observations) and
[test privacy](../testing-games.md#check-privacy-and-rejection).

## 4. Randomness is part of the position

A shuffled deck makes a game interesting and makes bugs hard to reproduce.
HyperToken lets a game be both random and repeatable: the same seed and the
same decisions always give the same match.

Each match has a 32-bit **seed**. Setup, moves and rules draw random numbers
from a managed stream (`random.next()`, `random.int()`, `random.shuffle()`)
instead of `Math.random()`. The stream's current state, its **cursor**, is
saved with the position and advances only when a move is accepted. A fork or
save picks up where the stream left off instead of restarting it.

Validation and observation callbacks get no access to the stream, and each
simulation agent gets its own. A bot's extra draws therefore never change the
cards dealt to everyone else. Reading the clock, `Math.random()` or a network
result inside a game callback breaks repeatability; pass such values in as
setup inputs or moves instead.

See [managed randomness](../examples/custom-game.md#managed-randomness).

## 5. Simulation runs many matches

To compare strategies or find rare bugs, you need to play thousands of
matches without people. Simulation does that.

A **simulation agent** is a function. It receives what one player can see and
its own random stream, and returns the zero-based index of the menu item to
play. It sees exactly what a player session would.

`simulateMatch()` drives one match: it finds the first active player with a
legal choice, asks that player's agent and submits the choice through the
same checked play. It stops when the game finishes, a decision budget runs
out, nobody can act, or a move is rejected or fails, and it reports why.

`simulateBatch()` runs a numbered series of independent matches from one
batch seed. Each case's seeds depend only on the batch seed and the case's
index, so you can rerun case 417 alone and get the same result as in the
full run.

For disposable experiments and training, matches can run in **memory**: the
same definition and rules, without building a persistent document. See
[simulate a match](../examples/custom-game.md#simulate-a-match) and
[simulate a batch](../examples/custom-game.md#simulate-a-batch).

## 6. Records make histories verifiable

A report that a game went wrong in match 417 is only useful if you can run
that match again and see where it diverged.

A **record** is an optional, host-only log of a match: the game's identity,
its seed and setup inputs, and every accepted decision with the rules it
fired. After setup and after each decision it also stores a **checkpoint**:
a short fingerprint (hash) of the position, the random cursor and, when the
game defines player views, a fingerprint of every player's observation and
menu.

`game.replay(record)` runs setup again, submits each recorded decision
through the rules, and compares the checkpoints and the rules that fired.
If the rules or data have changed, it reports the first point of divergence. Replay never asks a
player or agent to choose again.

`game.debugReplay(record)` lets you step through a recorded game, inspect any
player's observation at any point and **fork** an alternative line from a
verified decision. A fork, a snapshot and a save all **continue** a
position; only replay **verifies** how the game got there.

See [recording and verified replay](deterministic-replay.md).

## 7. Humans and AI use the same interface

Every kind of player works through a player session. Adapters translate that
session into the form each participant needs:

| Participant | Adapter or host | What it receives |
| --- | --- | --- |
| Human | `createHumanAdapter` | Labeled, numbered choices for a terminal or UI |
| Language model | `createMcpAdapter`, `createPlayerMcpServer` | `game_observe` and `game_play` tools |
| Trained policy | `createRLAdapter` | Numeric features, an action mask and a reward |
| Training loop | `SessionGym`, `SessionAEC`, `SessionParallel` | Gym- and PettingZoo-style episodes |
| Script or bot | `SimulationAgent` | The observation and a menu index to return |

Each adapter remembers which menu it showed. If what the player can see
changes before the choice arrives, the stale choice is rejected and the
participant reads a new menu. You can mix all of them in one match and later
replay that match without any of them. See [player adapters](../examples/custom-game.md#player-adapters),
[MCP](../ai/mcp.md) and [RL environments](../ai/rl-environments.md).

## 8. Where a match runs

A match has one of two **backends**. Both run the same rules, randomness and
player views, and produce the same records.

- **Document** (the default for `game.create()` and `simulateBatch()`): the
  match is stored in an [Automerge document](crdt-state.md), a data structure
  that several copies can edit and later merge. The HyperToken **Engine**
  manages it. Use it for games you save, fork, host in a room or synchronize.
- **Memory**: the match keeps only its position, cursor and optional record.
  Use it for fast simulation and training. The reference training
  environments use it by default. Replaying a memory record produces a
  document match you can continue or save.

Everything beyond the definition is optional. [Storage adapters](../api/storage-api.md)
save document matches in memory, files or IndexedDB. The experimental
[modeling helpers](../api/model.md) offer plain-data cards, decks and zones.
The [advanced Engine API](../api/engine-api.md) adds replicated tokens,
stacks and spaces, registry actions and peer sync for applications that need
direct control of the document.

### Sync and hidden information

Automerge makes copies of a document converge. It doesn't make their moves
legal, and any copy of the full document contains every hidden card. For
competitive games or hidden information, let one
[authoritative server](../networking/authoritative-server.md) keep the match
and send each connection only its own view.

## Vocabulary

| Term | Meaning |
| --- | --- |
| Definition | The rules, written once with `defineGame()` |
| Match | One game in progress, created by the host |
| Position | The complete JSON state of a match at one moment (`state` in code) |
| Move | A command a player submits: a name and optional payload |
| Decision | An accepted move, including one that changes nothing |
| Rule | An automatic consequence that settles before a move commits |
| Host | The program that owns a match, its seed, records and saves |
| Player, seat | A participant identified by a player ID |
| Observation | One player's view, status and menu |
| Menu | The ordered list of complete legal moves for one player |
| Player session | Access to one seat of one match |
| Adapter | A player session presented for a human, model or policy |
| Simulation agent | A function that chooses a menu index in a simulation |
| Policy | A strategy or trained model that picks an action slot from numeric features |
| Seed, cursor | The 32-bit number that starts a match's random stream, and the stream's current state |
| Record | A host-only history of accepted decisions with checkpoints |
| Checkpoint | Fingerprints of the position and player views, plus the random cursor, taken after setup and each decision and compared during replay |
| Fork | An independent continuation of a document match |
| Snapshot, save | A captured document match that can continue later, without verifying its history |
| Backend | Where a match runs: `"document"` or `"memory"` |
| Document match, memory match | A match on that backend |
| Engine | The advanced host that manages a document match's Automerge document |
| Episode | A reinforcement-learning term: one training run, from reset to the end of a match. `GameEpisode` is also the TypeScript type shared by matches on both backends. |

## What HyperToken doesn't provide

- A renderer, art pipeline or visual editor. You build the interface.
- Generalized action spaces. The stable player interfaces assume a finite
  menu of complete moves; continuous or very large action spaces are future
  work.
- Cryptographic fairness. Managed randomness is repeatable, not
  unpredictable, and players trust the host that runs the rules.

## Next steps

- Run the [quick start](../quick-start.md): one file, a human and a bot, and
  a verified replay.
- [Write a TypeScript game](../examples/custom-game.md) from first move to
  simulation.
- Read the [framework contracts for 1.0](../api/contracts.md) to see which
  interfaces are stable, advanced or experimental.
- Browse the [seven reference games](../examples/index.md).
