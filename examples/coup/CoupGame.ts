/*
 * Copyright 2025 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Coup - Bluffing/Deception Card Game
 *
 * Players bluff about which role cards they hold to take powerful actions.
 * Other players can challenge claims - but if wrong, they lose influence.
 *
 * Roles:
 * - Duke: Tax (take 3 coins), blocks Foreign Aid
 * - Assassin: Assassinate (pay 3, target loses influence)
 * - Captain: Steal (take 2 from another), blocks stealing
 * - Ambassador: Exchange cards, blocks stealing
 * - Contessa: Blocks assassination
 *
 * Last player with influence wins.
 *
 * Engine integration: public actions commit state through game:setState.
 * Use getObservation() rather than getState() for player-facing views.
 */

import { mulberry32, shuffleArray } from "../../core/random.js";
import { Engine } from "../../engine/Engine.js";

// ============================================================================
// Types
// ============================================================================

export const ROLES = ["duke", "assassin", "captain", "ambassador", "contessa"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  "income",      // Take 1 coin (no role)
  "foreign_aid", // Take 2 coins (blockable by Duke)
  "coup",        // Pay 7, force lose influence (unblockable)
  "tax",         // Duke: Take 3 coins
  "assassinate", // Assassin: Pay 3, target loses influence
  "steal",       // Captain: Take 2 from target
  "exchange",    // Ambassador: Draw 2, keep what you want
] as const;
export type ActionType = (typeof ACTIONS)[number];

export interface CoupCard {
  role: Role;
  revealed: boolean;
}

export interface PlayerState {
  coins: number;
  cards: CoupCard[];
  alive: boolean;
}

export type GamePhase =
  | "action"      // Current player chooses action
  | "challenge"   // Others can challenge the action claim
  | "block"       // Target can attempt to block
  | "block_challenge" // Others can challenge the block
  | "lose_influence"  // Player must choose card to lose
  | "exchange"    // Ambassador choosing cards
  | "complete";

export interface PendingAction {
  type: ActionType;
  player: number;
  target?: number;
  claimedRole?: Role;
}

export interface CoupGameState {
  players: PlayerState[];
  deck: Role[];
  currentPlayer: number;
  phase: GamePhase;
  pendingAction: PendingAction | null;
  pendingBlock: { player: number; claimedRole: Role } | null;
  mustLoseInfluence: number | null;
  exchangeCards: Role[] | null;
  winner: number | null;
  lastAction: string | null;
  turnNumber: number;
}

export interface CoupConfig {
  numPlayers?: number;
  seed?: number | null;
}

// ============================================================================
// Constants
// ============================================================================

const CARDS_PER_ROLE = 3;
const STARTING_COINS = 2;
const COUP_COST = 7;
const ASSASSINATE_COST = 3;
const MUST_COUP_THRESHOLD = 10;

// Which roles can block which actions
const BLOCK_ROLES: Record<string, Role[]> = {
  foreign_aid: ["duke"],
  assassinate: ["contessa"],
  steal: ["captain", "ambassador"],
};

// ============================================================================
// Seeded Random
// ============================================================================

class SeededRandom {
  private readonly next: () => number;

  constructor(seed = Date.now()) {
    this.next = mulberry32(seed);
  }

  shuffle<T>(array: T[]): T[] {
    return shuffleArray([...array], Math.floor(this.next() * 2 ** 32));
  }
}

// ============================================================================
// CoupGame Class
// ============================================================================

export class CoupGame {
  readonly engine: Engine;
  private config: Required<CoupConfig>;
  private rng: SeededRandom;
  readonly ready: Promise<void>;

  constructor(engine: Engine, config: CoupConfig = {}) {
    const numPlayers = config.numPlayers ?? 2;
    if (numPlayers < 2 || numPlayers > 6) {
      throw new Error("Coup requires 2-6 players");
    }

    this.engine = engine;
    this.config = {
      numPlayers,
      seed: config.seed ?? null,
    };

    this.rng = new SeededRandom(this.config.seed ?? undefined);
    this.ready = this._initState();
  }

  // ── CRDT state helpers ─────────────────────────────────────────────────────

  private get state(): CoupGameState {
    return this.engine.session.state.coup as unknown as CoupGameState;
  }

  private async mergeState(updates: Partial<CoupGameState>): Promise<void> {
    await this.engine.dispatch("game:setState", { key: "coup", value: updates });
  }

  private async updateState(update: (draft: CoupGameState) => void): Promise<void> {
    const draft = this.getState();
    update(draft);
    await this.mergeState(draft);
  }

  // ── Initialization ─────────────────────────────────────────────────────────

  private async _initState(): Promise<void> {
    const initialState = this._computeInitialState();

    await this.engine.dispatch("game:setState", { key: "coup", value: initialState, replace: true });

    // Create engine agents — influence tracked as a resource
    for (let i = 0; i < this.config.numPlayers; i++) {
      await this.engine.dispatch("agent:create", { name: `player-${i}`, meta: { playerIndex: i } });
      await this.engine.dispatch("agent:giveResource", {
        name: `player-${i}`,
        resource: "influence",
        amount: 2,
      });
    }

    await this.engine.dispatch("game:loopInit", { maxTurns: 1000 });
    await this.engine.dispatch("game:loopStart");
  }

  private _computeInitialState(): CoupGameState {
    // Create and shuffle deck (3 of each role)
    const deck: Role[] = [];
    for (const role of ROLES) {
      for (let i = 0; i < CARDS_PER_ROLE; i++) {
        deck.push(role);
      }
    }
    const shuffledDeck = this.rng.shuffle(deck);

    // Deal 2 cards to each player
    const players: PlayerState[] = [];
    for (let i = 0; i < this.config.numPlayers; i++) {
      players.push({
        coins: STARTING_COINS,
        cards: [
          { role: shuffledDeck.pop()!, revealed: false },
          { role: shuffledDeck.pop()!, revealed: false },
        ],
        alive: true,
      });
    }

    return {
      players,
      deck: shuffledDeck,
      currentPlayer: 0,
      phase: "action",
      pendingAction: null,
      pendingBlock: null,
      mustLoseInfluence: null,
      exchangeCards: null,
      winner: null,
      lastAction: null,
      turnNumber: 0,
    };
  }

  async reset(seed?: number): Promise<void> {
    await this.ready;
    if (seed !== undefined) {
      this.rng = new SeededRandom(seed);
    } else if (this.config.seed !== null) {
      this.rng = new SeededRandom(this.config.seed);
    } else {
      this.rng = new SeededRandom();
    }

    // Remove existing agents before re-creating
    for (let i = 0; i < this.config.numPlayers; i++) {
      await this.engine.dispatch("agent:remove", { name: `player-${i}` });
    }

    await this._initState();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  getState(): CoupGameState {
    return JSON.parse(JSON.stringify(this.state));
  }

  /**
   * Get observation for a player (can only see own cards, others' revealed cards)
   */
  getObservation(playerIndex: number) {
    const s = this.state;
    const player = s.players[playerIndex];

    return {
      myCards: player.cards.map(c => ({ role: c.role, revealed: c.revealed })),
      myCoins: player.coins,
      otherPlayers: s.players.map((p, i) => ({
        playerIndex: i,
        coins: p.coins,
        cardCount: p.cards.filter(c => !c.revealed).length,
        revealedCards: p.cards.filter(c => c.revealed).map(c => c.role),
        alive: p.alive,
      })).filter((_, i) => i !== playerIndex),
      currentPlayer: s.currentPlayer,
      phase: s.phase,
      pendingAction: s.pendingAction,
      pendingBlock: s.pendingBlock,
      mustLoseInfluence: s.mustLoseInfluence,
      exchangeOptions: s.exchangeCards && s.phase === "exchange" && s.currentPlayer === playerIndex
        ? s.exchangeCards
        : null,
      winner: s.winner,
      lastAction: s.lastAction,
    };
  }

  get numPlayers(): number {
    return this.config.numPlayers;
  }

  /**
   * Get valid actions for a player in current state
   */
  getValidActions(playerIndex: number): string[] {
    const s = this.state;
    const actions: string[] = [];
    const player = s.players[playerIndex];

    if (!player?.alive || s.winner !== null) {
      return [];
    }

    switch (s.phase) {
      case "action":
        if (playerIndex !== s.currentPlayer) return [];

        // Must coup if 10+ coins
        if (player.coins >= MUST_COUP_THRESHOLD) {
          for (let t = 0; t < this.config.numPlayers; t++) {
            if (t !== playerIndex && s.players[t].alive) {
              actions.push(`coup:${t}`);
            }
          }
          return actions;
        }

        // Basic actions
        actions.push("income");
        actions.push("foreign_aid");

        // Coup if can afford
        if (player.coins >= COUP_COST) {
          for (let t = 0; t < this.config.numPlayers; t++) {
            if (t !== playerIndex && s.players[t].alive) {
              actions.push(`coup:${t}`);
            }
          }
        }

        // Role actions (can claim even without the role - bluffing!)
        actions.push("tax"); // Claim Duke

        if (player.coins >= ASSASSINATE_COST) {
          for (let t = 0; t < this.config.numPlayers; t++) {
            if (t !== playerIndex && s.players[t].alive) {
              actions.push(`assassinate:${t}`);
            }
          }
        }

        for (let t = 0; t < this.config.numPlayers; t++) {
          if (t !== playerIndex && s.players[t].alive && s.players[t].coins > 0) {
            actions.push(`steal:${t}`);
          }
        }

        actions.push("exchange");
        break;

      case "challenge":
        // Anyone except action player can challenge
        if (playerIndex === s.pendingAction?.player) {
          return [];
        }
        actions.push("challenge");
        actions.push("pass");
        break;

      case "block":
        // Only target can block (for targeted actions) or anyone for foreign_aid
        {
          const pending = s.pendingAction;
          if (!pending) return [];

          if (pending.type === "foreign_aid") {
            if (playerIndex !== pending.player) {
              actions.push("block:duke");
              actions.push("pass");
            }
          } else if (pending.target === playerIndex) {
            const blockers = BLOCK_ROLES[pending.type];
            if (blockers) {
              for (const role of blockers) {
                actions.push(`block:${role}`);
              }
            }
            actions.push("pass");
          }
        }
        break;

      case "block_challenge":
        // Anyone except blocker can challenge the block
        if (playerIndex === s.pendingBlock?.player) {
          return [];
        }
        actions.push("challenge");
        actions.push("pass");
        break;

      case "lose_influence":
        if (playerIndex !== s.mustLoseInfluence) return [];
        {
          const hiddenCards = player.cards
            .map((c, i) => ({ card: c, index: i }))
            .filter(x => !x.card.revealed);
          for (const { index } of hiddenCards) {
            actions.push(`lose:${index}`);
          }
        }
        break;

      case "exchange":
        if (playerIndex !== s.currentPlayer) return [];
        {
          const numToKeep = player.cards.filter(c => !c.revealed).length;
          const available = s.exchangeCards?.length ?? 0;
          actions.push(...this.generateExchangeChoices(available, numToKeep));
        }
        break;
    }

    return actions;
  }

  private generateExchangeChoices(available: number, keep: number): string[] {
    const choices: string[] = [];
    const indices = Array.from({ length: available }, (_, i) => i);

    function combinations(arr: number[], k: number, start: number, current: number[]): void {
      if (current.length === k) {
        choices.push(`keep:${current.join(",")}`);
        return;
      }
      for (let i = start; i < arr.length; i++) {
        current.push(arr[i]);
        combinations(arr, k, i + 1, current);
        current.pop();
      }
    }

    combinations(indices, keep, 0, []);
    return choices;
  }

  /**
   * Execute an action
   */
  async action(playerIndex: number, actionStr: string): Promise<{ success: boolean; message: string }> {
    await this.ready;
    const valid = this.getValidActions(playerIndex);
    if (!valid.includes(actionStr)) {
      return { success: false, message: `Invalid action: ${actionStr}` };
    }

    const [action, param] = actionStr.split(":");
    let message = "";

    switch (this.state.phase) {
      case "action":
        message = await this.handleAction(playerIndex, action, param);
        break;

      case "challenge":
        message = await this.handleChallenge(playerIndex, action === "challenge");
        break;

      case "block":
        message = await this.handleBlock(playerIndex, action, param);
        break;

      case "block_challenge":
        message = await this.handleBlockChallenge(playerIndex, action === "challenge");
        break;

      case "lose_influence":
        message = await this.handleLoseInfluence(playerIndex, parseInt(param));
        break;

      case "exchange":
        message = await this.handleExchange(playerIndex, param);
        break;
    }

    await this.mergeState({ lastAction: message });
    await this.checkWinner();
    return { success: true, message };
  }

  private async handleAction(player: number, action: string, param?: string): Promise<string> {
    const target = param ? parseInt(param) : undefined;

    switch (action) {
      case "income":
        await this.updateState(draft => {
          draft.players[player].coins += 1;
        });
        await this.advanceTurn();
        return `Player ${player} takes income (1 coin)`;

      case "foreign_aid":
        await this.mergeState({ pendingAction: { type: "foreign_aid", player }, phase: "block" });
        return `Player ${player} attempts foreign aid`;

      case "coup":
        await this.updateState(draft => {
          draft.players[player].coins -= COUP_COST;
          this.finishWithInfluenceLoss(draft, target!);
        });
        return `Player ${player} coups player ${target}`;

      case "tax":
        await this.mergeState({
          pendingAction: { type: "tax", player, claimedRole: "duke" },
          phase: "challenge",
        });
        return `Player ${player} claims Duke, takes tax`;

      case "assassinate":
        await this.updateState(draft => {
          draft.players[player].coins -= ASSASSINATE_COST;
          draft.pendingAction = { type: "assassinate", player, target, claimedRole: "assassin" };
          draft.phase = "challenge";
        });
        return `Player ${player} claims Assassin, targets ${target}`;

      case "steal":
        await this.mergeState({
          pendingAction: { type: "steal", player, target, claimedRole: "captain" },
          phase: "challenge",
        });
        return `Player ${player} claims Captain, steals from ${target}`;

      case "exchange":
        await this.mergeState({
          pendingAction: { type: "exchange", player, claimedRole: "ambassador" },
          phase: "challenge",
        });
        return `Player ${player} claims Ambassador, exchanges`;

      default:
        return "Unknown action";
    }
  }

  private async handleChallenge(challenger: number, didChallenge: boolean): Promise<string> {
    if (!didChallenge) {
      return this.proceedAfterChallenge();
    }

    const pending = this.state.pendingAction!;
    const claimedRole = pending.claimedRole!;
    const claimant = pending.player;
    const claimantCards = this.state.players[claimant].cards;

    const hasRole = claimantCards.some(c => !c.revealed && c.role === claimedRole);

    if (hasRole) {
      // Challenge fails — claimant shuffles the card back and draws new
      const cardIndex = claimantCards.findIndex(c => !c.revealed && c.role === claimedRole);
      const currentDeck = [...this.state.deck, claimantCards[cardIndex].role];
      const newDeck = this.rng.shuffle(currentDeck);
      const newCard: CoupCard = { role: newDeck.pop()!, revealed: false };

      await this.updateState(draft => {
        draft.mustLoseInfluence = challenger;
        draft.phase = "lose_influence";
        draft.players[claimant].cards[cardIndex] = newCard;
        draft.deck = newDeck;
      });

      return `Player ${challenger} challenges - FAILS! Player ${claimant} had ${claimedRole}`;
    } else {
      // Challenge succeeds — claimant loses influence, action cancelled
      const refundCoins = pending.type === "assassinate" ? ASSASSINATE_COST : 0;

      await this.updateState(draft => {
        draft.mustLoseInfluence = claimant;
        draft.phase = "lose_influence";
        draft.pendingAction = null;
        if (refundCoins > 0) {
          draft.players[claimant].coins += refundCoins;
        }
      });

      return `Player ${challenger} challenges - SUCCESS! Player ${claimant} didn't have ${claimedRole}`;
    }
  }

  private async proceedAfterChallenge(): Promise<string> {
    const pending = this.state.pendingAction!;

    if (BLOCK_ROLES[pending.type]) {
      await this.mergeState({ phase: "block" });
      return "No challenge - proceeding to block phase";
    }

    return this.executeAction();
  }

  private async handleBlock(blocker: number, action: string, role?: string): Promise<string> {
    if (action === "pass") {
      return this.executeAction();
    }

    await this.mergeState({
      pendingBlock: { player: blocker, claimedRole: role as Role },
      phase: "block_challenge",
    });
    return `Player ${blocker} blocks with ${role}`;
  }

  private async handleBlockChallenge(challenger: number, didChallenge: boolean): Promise<string> {
    if (!didChallenge) {
      await this.updateState(draft => {
        draft.pendingAction = null;
        draft.pendingBlock = null;
      });
      await this.advanceTurn();
      return "Block successful - action cancelled";
    }

    const block = this.state.pendingBlock!;
    const blockerCards = this.state.players[block.player].cards;
    const hasRole = blockerCards.some(c => !c.revealed && c.role === block.claimedRole);

    if (hasRole) {
      // Block challenge fails — blocker shuffles card and draws new
      const cardIndex = blockerCards.findIndex(c => !c.revealed && c.role === block.claimedRole);
      const currentDeck = [...this.state.deck, blockerCards[cardIndex].role];
      const newDeck = this.rng.shuffle(currentDeck);
      const newCard: CoupCard = { role: newDeck.pop()!, revealed: false };

      await this.updateState(draft => {
        draft.mustLoseInfluence = challenger;
        draft.phase = "lose_influence";
        draft.pendingAction = null;
        draft.players[block.player].cards[cardIndex] = newCard;
        draft.deck = newDeck;
      });

      return `Block challenge FAILS - blocker had ${block.claimedRole}`;
    } else {
      // Block challenge succeeds — blocker loses influence, action proceeds
      await this.updateState(draft => {
        draft.mustLoseInfluence = block.player;
        draft.phase = "lose_influence";
      });

      return `Block challenge SUCCESS - blocker didn't have ${block.claimedRole}`;
    }
  }

  private async executeAction(): Promise<string> {
    const pending = this.state.pendingAction!;
    const player = pending.player;

    switch (pending.type) {
      case "foreign_aid":
        await this.updateState(draft => {
          draft.players[player].coins += 2;
        });
        await this.advanceTurn();
        return "Foreign aid successful (+2 coins)";

      case "tax":
        await this.updateState(draft => {
          draft.players[player].coins += 3;
        });
        await this.advanceTurn();
        return "Tax successful (+3 coins)";

      case "assassinate":
        await this.updateState(draft => this.finishWithInfluenceLoss(draft, pending.target!));
        return `Assassination proceeds - player ${pending.target} must lose influence`;

      case "steal": {
        const stolen = Math.min(2, this.state.players[pending.target!].coins);
        await this.updateState(draft => {
          draft.players[pending.target!].coins -= stolen;
          draft.players[player].coins += stolen;
        });
        await this.advanceTurn();
        return `Steal successful (${stolen} coins)`;
      }

      case "exchange": {
        const drawn = [this.state.deck[this.state.deck.length - 1], this.state.deck[this.state.deck.length - 2]];
        const playerCards = this.state.players[player].cards.filter(c => !c.revealed).map(c => c.role);

        await this.updateState(draft => {
          draft.deck.splice(draft.deck.length - 2, 2);
          draft.exchangeCards = [...playerCards, ...drawn];
          draft.phase = "exchange";
        });
        return "Exchange - choose cards to keep";
      }

      default:
        await this.advanceTurn();
        return "Action completed";
    }
  }

  private finishWithInfluenceLoss(draft: CoupGameState, target: number): void {
    // A resolved attack is already spent. Only influence lost in a challenge can leave an action to resume.
    draft.pendingAction = null;
    draft.pendingBlock = null;
    draft.mustLoseInfluence = target;
    draft.phase = "lose_influence";
  }

  private async handleLoseInfluence(player: number, cardIndex: number): Promise<string> {
    const card = this.state.players[player].cards[cardIndex];
    const remainingHidden = this.state.players[player].cards.filter((c, i) => !c.revealed && i !== cardIndex).length;
    const isEliminated = remainingHidden === 0;

    await this.updateState(draft => {
      draft.players[player].cards[cardIndex].revealed = true;
      if (isEliminated) {
        draft.players[player].alive = false;
      }
      draft.mustLoseInfluence = null;
    });

    if (isEliminated) {
      await this.engine.dispatch("agent:setMeta", { name: `player-${player}`, key: "status", value: "eliminated" });
      await this.engine.dispatch("agent:setActive", { name: `player-${player}`, active: false });
    }

    // Sync influence resource
    await this.engine.dispatch("agent:takeResource", { name: `player-${player}`, resource: "influence", amount: 1 });

    // Resume an action that was waiting on a challenge, unless its target was just eliminated.
    const { pendingAction, pendingBlock, players } = this.state;
    if (pendingAction && players.filter(p => p.alive).length > 1 &&
        (pendingAction.target === undefined || players[pendingAction.target].alive)) {
      const result = pendingBlock ? await this.executeAction() : await this.proceedAfterChallenge();
      await this.mergeState({ pendingBlock: null });
      return `Player ${player} loses ${card.role}. ${result}`;
    }

    await this.updateState(draft => {
      draft.pendingAction = null;
      draft.pendingBlock = null;
    });
    await this.advanceTurn();
    return `Player ${player} loses ${card.role}`;
  }

  private async handleExchange(player: number, keepIndices: string): Promise<string> {
    const indices = keepIndices.split(",").map(Number);
    const allCards = this.state.exchangeCards!;
    const keptRoles = indices.map(i => allCards[i]);
    const returnedRoles = allCards.filter((_, i) => !indices.includes(i));

    // Compute new card array for the player (replace hidden cards with kept ones)
    const playerCards = [...this.state.players[player].cards];
    let keptIdx = 0;
    for (let i = 0; i < playerCards.length; i++) {
      if (!playerCards[i].revealed) {
        playerCards[i] = { role: keptRoles[keptIdx++], revealed: false };
      }
    }

    const newDeck = this.rng.shuffle([...this.state.deck, ...returnedRoles]);

    await this.updateState(draft => {
      draft.players[player].cards = playerCards;
      draft.deck = newDeck;
      draft.exchangeCards = null;
      draft.pendingAction = null;
    });

    await this.advanceTurn();
    return "Exchange complete";
  }

  private async advanceTurn(): Promise<void> {
    const s = this.state;
    let next = (s.currentPlayer + 1) % this.config.numPlayers;
    while (!s.players[next].alive && next !== s.currentPlayer) {
      next = (next + 1) % this.config.numPlayers;
    }

    await this.updateState(draft => {
      draft.phase = "action";
      draft.turnNumber = (draft.turnNumber ?? 0) + 1;
      draft.currentPlayer = next;
      draft.pendingAction = null;
      draft.pendingBlock = null;
    });

    await this.engine.dispatch("game:nextTurn", { agentCount: this.config.numPlayers });
  }

  private async checkWinner(): Promise<void> {
    const s = this.state;
    const alivePlayers = s.players
      .map((p, i) => ({ alive: p.alive, index: i }))
      .filter(p => p.alive);

    if (alivePlayers.length === 1 && s.winner === null) {
      const winnerIndex = alivePlayers[0].index;
      await this.mergeState({ winner: winnerIndex, phase: "complete" });
      await this.engine.dispatch("game:end", {
        winner: `player-${winnerIndex}`,
        reason: "last_standing",
      });
      await this.engine.dispatch("game:loopStop", { phase: "complete" });
    }
  }

  render(): void {
    const s = this.state;
    console.log("\n" + "=".repeat(50));
    console.log("COUP");
    console.log("=".repeat(50));
    console.log(`Turn: ${s.turnNumber} | Phase: ${s.phase}`);
    console.log(`Current player: ${s.currentPlayer}`);

    for (let i = 0; i < this.config.numPlayers; i++) {
      const p = s.players[i];
      const marker = i === s.currentPlayer ? "→ " : "  ";
      const status = p.alive ? "" : " [ELIMINATED]";
      const cards = p.cards.map(c => c.revealed ? `[${c.role}]` : "?").join(" ");
      console.log(`${marker}Player ${i}: ${p.coins} coins | ${cards}${status}`);
    }

    if (s.lastAction) {
      console.log(`\nLast: ${s.lastAction}`);
    }
    if (s.winner !== null) {
      console.log(`\n*** PLAYER ${s.winner} WINS ***`);
    }
  }
}

// ============================================================================
// Action Encoding
// ============================================================================

export function getActionSpaceSize(numPlayers: number): number {
  // Simplified action space:
  // income, foreign_aid, tax, exchange = 4
  // coup, assassinate, steal per target = 3 * (numPlayers - 1)
  // challenge, pass = 2
  // block:duke, block:contessa, block:captain, block:ambassador = 4
  // lose:0, lose:1 = 2
  // keep combinations (up to 6 for exchange) ≈ 15
  return 4 + 3 * (numPlayers - 1) + 2 + 4 + 2 + 15;
}
