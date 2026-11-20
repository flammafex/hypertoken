# Coup

A bluffing and deception card game where players claim to have role cards to take powerful actions. Challenge lies—but if you're wrong, you lose influence!

## Overview

Each player has 2 hidden role cards. On your turn, claim any role's action—even if you don't have it. Other players can challenge your claim. Last player with influence wins.

## Quick Start

```typescript
import { CoupGame } from './CoupGame.js';
import { Engine } from '../../engine/Engine.js';

// Create 4-player game
const game = new CoupGame(new Engine(), { numPlayers: 4 });
await game.ready;

// Get valid actions
const actions = game.getValidActions(0);
// => ['income', 'foreign_aid', 'tax', 'steal:1', 'steal:2', ...]

// Claim Duke and take 3 coins
await game.action(0, 'tax');

// Another player challenges
await game.action(1, 'challenge');
```

## Roles

| Role | Action | Effect | Can Block |
|------|--------|--------|-----------|
| Duke | Tax | Take 3 coins | Foreign Aid |
| Assassin | Assassinate | Pay 3, target loses influence | - |
| Captain | Steal | Take 2 coins from target | Stealing |
| Ambassador | Exchange | Draw 2, keep what you want | Stealing |
| Contessa | - | - | Assassination |

## Actions

| Action | Cost | Blockable | Challengeable |
|--------|------|-----------|---------------|
| Income | - | No | No |
| Foreign Aid | - | Duke | No |
| Coup | 7 coins | No | No |
| Tax | - | No | Yes (Duke) |
| Assassinate | 3 coins | Contessa | Yes (Assassin) |
| Steal | - | Captain/Ambassador | Yes (Captain) |
| Exchange | - | No | Yes (Ambassador) |

## Game Flow

```
Action Phase → Challenge? → Block? → Block Challenge? → Resolution
     ↓             ↓           ↓            ↓
  Player       Challenger   Target     Challenger
  claims       doubts the   claims     doubts the
  a role       claim        a role     block
```

## Game Phases

- **action:** Current player chooses action
- **challenge:** Others can challenge the action claim
- **block:** Target can attempt to block
- **block_challenge:** Others can challenge the block
- **lose_influence:** Player chooses card to reveal/lose
- **exchange:** Ambassador choosing cards to keep

## Configuration

```typescript
const game = new CoupGame(new Engine(), {
  numPlayers: 4,  // 2-6 players
  seed: 12345     // For reproducible games
});
```

## AEC Interface (Reinforcement Learning)

This example includes an Agent-Environment Cycle wrapper for RL training:

```typescript
import { CoupAEC } from './CoupAEC.js';

const env = new CoupAEC({ numPlayers: 4 });
await env.reset(42);
for (const agent of env.agentIteration()) {
  const move = env.actionMask(agent).findIndex(Boolean);
  await env.step(move);
}
env.close();
```

### Observation Space

`CoupAEC.observe(agent)` returns a numeric vector with public claims, own cards, revealed opponent cards, and private exchange choices when the acting player is exchanging. The underlying `CoupGame.getObservation(playerIndex)` returns a structured view; selected fields look like:

```typescript
{
  myCards: [{ role: 'duke', revealed: false }, { role: 'captain', revealed: false }],
  myCoins: 5,
  otherPlayers: [
    { coins: 3, cardCount: 2, revealedCards: [] },
    { coins: 7, cardCount: 1, revealedCards: ['contessa'] }
  ],
  phase: 'action',
  pendingAction: null
}
```

`CoupAEC` currently selects the first eligible actor for a response phase; it is a benchmark variant, not a complete implementation of multiplayer priority negotiation. The Python bridge starts with `npm run bridge -- --env coup --players 4`.

### Action Space

- `income` - Take 1 coin (safe, no bluff)
- `foreign_aid` - Take 2 coins (blockable by Duke)
- `coup:X` - Pay 7, force player X to lose influence
- `tax` - Claim Duke, take 3 coins
- `steal:X` - Claim Captain, take 2 from player X
- `assassinate:X` - Claim Assassin, pay 3, target loses influence
- `exchange` - Claim Ambassador, swap cards
- `challenge` - Challenge current claim
- `pass` - Allow action/block to proceed
- `block:ROLE` - Block with claimed role
- `lose:INDEX` - Choose which card to lose

## What You'll Learn

- **Bluffing games:** Actions based on claims, not facts
- **Multi-phase turns:** Challenge/block chains
- **Social deduction:** Reading opponent behavior
- **AEC pattern:** Standard interface for RL agents

## Web UI

Play one human against 1–5 computer opponents in the browser. The web UI is published as **Ouster** (and the 7-coin move as "Oust") to avoid the "Coup" trademark; code, action strings (`coup:<n>`) and file names keep the internal `coup` name.

```bash
node examples/coup/web/build.js        # writes coup.bundle.min.js + automerge.wasm (gitignored)
python3 -m http.server 8080 -d examples/coup/web
```

Serve `.wasm` as `application/wasm`. Only `examples/coup/web/` needs to be deployed once built.

## Computer opponent

`createCoupBot({ style, seed })` in `CoupBot.ts` returns a heuristic bot (`cautious`, `balanced` or `bold`). Its `chooseAction(observation, validActions, publicLog, botIndex)` must be given a JSON copy of `getObservation(botIndex)` and a public log of `{ player, action }` entries that omits private `keep:*` and `lose:*` choices. Run `npm run test:coup` for engine regressions and seeded bot games.

## Files

```
coup/
├── CoupGame.ts   # Core game logic
├── CoupBot.ts    # Heuristic computer opponent
├── CoupAEC.ts    # RL environment wrapper
├── index.ts      # Exports
└── web/          # Browser UI (PWA)
```

## Strategy Tips

- **Income is safe:** No bluffing risk when you need coins
- **Track revealed cards:** Know what roles are gone
- **Coup at 7:** Don't give opponents time to act
- **Bluff consistently:** If you claim Duke once, claim it again
- **Challenge suspicious plays:** Especially late game
