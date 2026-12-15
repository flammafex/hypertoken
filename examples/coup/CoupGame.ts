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

import {
  defineGame, type DeepReadonly, type GameInstance, type GameMove, type GameRandom, type MoveContext,
} from "hypertoken-monorepo";
import { shuffleArray } from "hypertoken-monorepo/engine";

export const ROLES = ["duke", "assassin", "captain", "ambassador", "contessa"] as const;
export type Role = (typeof ROLES)[number];
export const ACTIONS = ["income", "foreign_aid", "coup", "tax", "assassinate", "steal", "exchange"] as const;
export type ActionType = (typeof ACTIONS)[number];
export const CLAIMS = { tax: "duke", assassinate: "assassin", steal: "captain", exchange: "ambassador" } as const;
const BLOCKS = { foreign_aid: ["duke"], assassinate: ["contessa"], steal: ["captain", "ambassador"] } as const;
type BlockRole = (typeof BLOCKS)[keyof typeof BLOCKS][number];
export const COPIES_PER_ROLE = 3;
export const COUP_COST = 7;
const ASSASSINATE_COST = 3;
const MUST_COUP = 10;

export interface CoupConfig { numPlayers?: number }
export type CoupMoves = {
  income: void;
  foreign_aid: void;
  coup: { target: number };
  tax: void;
  assassinate: { target: number };
  steal: { target: number };
  exchange: void;
  challenge: void;
  pass: void;
  block: { role: BlockRole };
  lose: { index: number };
  keep: { indices: [number] | [number, number] };
};
export type CoupMove = GameMove<CoupMoves>;
export type CoupMatch = GameInstance<CoupGameState, CoupMoves, CoupPlayerView>;

export interface CoupCard { role: Role; revealed: boolean }
export interface PlayerState { coins: number; cards: CoupCard[]; alive: boolean }
export type GamePhase =
  | "action" | "challenge" | "block" | "block_challenge" | "lose_influence" | "exchange" | "complete";
interface Claim { player: number; claimedRole: Role }
export type PendingAction =
  | { type: "foreign_aid"; player: number; target?: never; claimedRole?: never }
  | (Claim & { type: "tax" | "exchange"; target?: never })
  | (Claim & { type: "assassinate" | "steal"; target: number });

interface PublicTurn {
  currentPlayer: number;
  phase: GamePhase;
  pendingAction: PendingAction | null;
  pendingBlock: Claim | null;
  mustLoseInfluence: number | null;
  winner: number | null;
  lastAction: string | null;
}
export interface CoupGameState extends PublicTurn {
  players: PlayerState[];
  deck: Role[];
  exchangeCards: Role[] | null;
  turnNumber: number;
  /** One slot per public decision. Private keeps and losses never enter this window. */
  claimWindow: (Claim | null)[];
}
export interface CoupPlayerView extends PublicTurn {
  myCards: CoupCard[];
  myCoins: number;
  otherPlayers: {
    playerIndex: number; coins: number; cardCount: number; revealedCards: Role[]; alive: boolean;
  }[];
  exchangeOptions: Role[] | null;
  recentClaims: Claim[];
}

type Position = DeepReadonly<CoupGameState>;

export function playerCount({ numPlayers = 2 }: CoupConfig): number {
  if (!Number.isInteger(numPlayers) || numPlayers < 2 || numPlayers > 6) {
    throw new RangeError("Coup requires 2–6 players");
  }
  return numPlayers;
}

export const seatId = (index: number) => `player_${index}`;
export const seatIndex = (player: string) => Number(player.slice("player_".length));

/** Stable labels for the existing policy slots and browser controls. */
export function coupMoveName(move: CoupMove): string {
  switch (move.type) {
    case "coup": case "assassinate": case "steal": return `${move.type}:${move.payload.target}`;
    case "block": return `block:${move.payload.role}`;
    case "lose": return `lose:${move.payload.index}`;
    case "keep": return `keep:${move.payload.indices.join(",")}`;
    default: return move.type;
  }
}

function shuffle(cards: Role[], random: GameRandom): Role[] {
  // The original deal and each reshuffle consumed one word to seed Fisher–Yates.
  return shuffleArray(cards, random.int(2 ** 32));
}

// A response window is one decision. Every eligible seat may submit it;
// the host chooses priority. Seat order gives AEC and simulation their first responder.
function activeSeats(state: Position): string[] {
  const { phase, pendingAction, pendingBlock, currentPlayer, mustLoseInfluence } = state;
  if (phase === "lose_influence") return [seatId(mustLoseInfluence!)];
  if (phase === "action" || phase === "exchange") return [seatId(currentPlayer)];
  if (phase === "block" && pendingAction?.target !== undefined) return [seatId(pendingAction.target)];
  const claimant = phase === "block_challenge" ? pendingBlock!.player : currentPlayer;
  return state.players.flatMap((p, i) => p.alive && i !== claimant ? [seatId(i)] : []);
}

function menu(view: DeepReadonly<CoupPlayerView>): CoupMove[] {
  const moves: CoupMove[] = [];
  switch (view.phase) {
    case "action": {
      const targets = view.otherPlayers.filter(p => p.alive);
      if (view.myCoins < MUST_COUP) moves.push({ type: "income" }, { type: "foreign_aid" });
      if (view.myCoins >= COUP_COST) {
        for (const p of targets) moves.push({ type: "coup", payload: { target: p.playerIndex } });
      }
      if (view.myCoins >= MUST_COUP) break;
      // Claims and blocks are available even without the corresponding card.
      moves.push({ type: "tax" });
      if (view.myCoins >= ASSASSINATE_COST) {
        for (const p of targets) moves.push({ type: "assassinate", payload: { target: p.playerIndex } });
      }
      for (const p of targets) {
        if (p.coins > 0) moves.push({ type: "steal", payload: { target: p.playerIndex } });
      }
      moves.push({ type: "exchange" });
      break;
    }
    case "challenge": case "block_challenge":
      return [{ type: "challenge" }, { type: "pass" }];
    case "block": {
      const type = view.pendingAction!.type;
      if (type === "tax" || type === "exchange") throw new Error("Unblockable claim");
      for (const role of BLOCKS[type]) moves.push({ type: "block", payload: { role } });
      moves.push({ type: "pass" });
      break;
    }
    case "lose_influence":
      view.myCards.forEach((card, index) => {
        if (!card.revealed) moves.push({ type: "lose", payload: { index } });
      });
      break;
    case "exchange": {
      const count = view.exchangeOptions!.length;
      // Two draws plus one or two live cards. Keep indices are strictly increasing.
      for (let i = 0; i < count; i++) {
        if (count === 3) moves.push({ type: "keep", payload: { indices: [i] } });
        else for (let j = i + 1; j < count; j++) moves.push({ type: "keep", payload: { indices: [i, j] } });
      }
      break;
    }
  }
  return moves;
}

// Retain the same 30 public decisions used by the bots, plus the claim
// currently being challenged. No bot needs a host log or mutable memory.
const CLAIM_MEMORY = 30;
function publicMove<Payload = void>(
  play: (context: MoveContext<CoupGameState>, payload: Payload) => Position,
) {
  return {
    apply(context: MoveContext<CoupGameState>, payload: Payload): Position {
      const next = play(context, payload);
      const claim = next.phase === "challenge" ? next.pendingAction : next.phase === "block_challenge" ? next.pendingBlock : null;
      const entry = claim?.claimedRole ? { player: claim.player, claimedRole: claim.claimedRole } : null;
      return { ...next, claimWindow: [...context.state.claimWindow.slice(-CLAIM_MEMORY), entry] };
    },
  };
}

function coins(state: Position, seat: number, amount: number): Position {
  return { ...state, players: state.players.map((p, i) => i === seat ? { ...p, coins: p.coins + amount } : p) };
}

function hand(state: Position, seat: number, cards: CoupCard[]): Position {
  const players = [...state.players];
  players[seat] = { ...players[seat], cards, alive: cards.some(c => !c.revealed) };
  return { ...state, players };
}

function advance(state: Position, lastAction: string): Position {
  let next = state.currentPlayer;
  do next = (next + 1) % state.players.length;
  while (!state.players[next].alive);
  return {
    ...state, phase: "action", currentPlayer: next, turnNumber: state.turnNumber + 1,
    pendingAction: null, pendingBlock: null, lastAction,
  };
}

function attack(state: Position, target: number, lastAction: string): Position {
  // An attack is spent. Only challenge losses may have an action to resume.
  return {
    ...state, phase: "lose_influence", mustLoseInfluence: target,
    pendingAction: null, pendingBlock: null, lastAction,
  };
}

function resolveAction(state: Position, allowBlock: boolean): Position {
  const pending = state.pendingAction!;
  const { player, target } = pending;
  if (allowBlock && target !== undefined) {
    return { ...state, phase: "block", lastAction: "No challenge - proceeding to block phase" };
  }
  switch (pending.type) {
    case "foreign_aid": return advance(coins(state, player, 2), "Foreign aid successful (+2 coins)");
    case "tax": return advance(coins(state, player, 3), "Tax successful (+3 coins)");
    case "assassinate":
      return attack(state, pending.target, `Assassination proceeds - player ${pending.target} must lose influence`);
    case "steal": {
      const stolen = Math.min(2, state.players[pending.target].coins);
      return advance(coins(coins(state, pending.target, -stolen), player, stolen), `Steal successful (${stolen} coins)`);
    }
    case "exchange": {
      const held = state.players[player].cards.filter(c => !c.revealed).map(c => c.role);
      return {
        ...state, phase: "exchange", deck: state.deck.slice(0, -2),
        exchangeCards: [...held, ...state.deck.slice(-2).reverse()], lastAction: "Exchange - choose cards to keep",
      };
    }
  }
}

function challenge({ state, player, random }: MoveContext<CoupGameState>): Position {
  const challenger = seatIndex(player);
  const block = state.pendingBlock;
  const claim = block ?? state.pendingAction!;
  const claimant = claim.player;
  const role = claim.claimedRole!;
  const cards = [...state.players[claimant].cards];
  const proof = cards.findIndex(c => !c.revealed && c.role === role);
  if (proof >= 0) {
    const deck = shuffle([...state.deck, role], random);
    cards[proof] = { role: deck.pop()!, revealed: false };
    return {
      ...hand(state, claimant, cards), deck, phase: "lose_influence", mustLoseInfluence: challenger,
      pendingAction: block ? null : state.pendingAction,
      lastAction: block ? `Block challenge FAILS - blocker had ${role}`
        : `Player ${challenger} challenges - FAILS! Player ${claimant} had ${role}`,
    };
  }
  const refund = !block && state.pendingAction?.type === "assassinate";
  return {
    ...refund ? coins(state, claimant, ASSASSINATE_COST) : state,
    phase: "lose_influence", mustLoseInfluence: claimant, pendingAction: block ? state.pendingAction : null,
    lastAction: block ? `Block challenge SUCCESS - blocker didn't have ${role}`
      : `Player ${challenger} challenges - SUCCESS! Player ${claimant} didn't have ${role}`,
  };
}

function lose(state: Position, index: number): Position {
  const seat = state.mustLoseInfluence!;
  const cards = [...state.players[seat].cards];
  cards[index] = { ...cards[index], revealed: true };
  const next = { ...hand(state, seat, cards), mustLoseInfluence: null };
  const message = `Player ${seat} loses ${cards[index].role}`;
  const { pendingAction: pending, pendingBlock, players } = next;
  if (!pending || players.filter(p => p.alive).length === 1 ||
      (pending.target !== undefined && !players[pending.target].alive)) {
    return advance(next, message);
  }
  // A proven action still allows a block. A disproven block cannot be tried again.
  const resumed = resolveAction({ ...next, pendingBlock: null }, !pendingBlock);
  return { ...resumed, lastAction: `${message}. ${resumed.lastAction}` };
}

export const coup = defineGame<CoupGameState, CoupMoves, CoupConfig, CoupPlayerView>({
  id: "coup",
  version: 1,
  setup(options, { random }) {
    const numPlayers = playerCount(options);
    const deck = shuffle(ROLES.flatMap(role => Array<Role>(COPIES_PER_ROLE).fill(role)), random);
    const players = Array.from({ length: numPlayers }, () => ({
      coins: 2, alive: true, cards: Array.from({ length: 2 }, () => ({ role: deck.pop()!, revealed: false })),
    }));
    return {
      players, deck, currentPlayer: 0, phase: "action", pendingAction: null, pendingBlock: null,
      mustLoseInfluence: null, exchangeCards: null, winner: null, lastAction: null, turnNumber: 0, claimWindow: [],
    };
  },
  observations: {
    players: state => state.players.map((_, i) => seatId(i)),
    status: state => state.winner === null
      ? { phase: "playing", activePlayers: activeSeats(state) }
      : { phase: "finished", winners: [seatId(state.winner)] },
    view({ state, player }) {
      const seat = seatIndex(player);
      const me = state.players[seat];
      const { currentPlayer, phase, pendingAction, pendingBlock, mustLoseInfluence, winner, lastAction } = state;
      const history = phase === "challenge" || phase === "block_challenge"
        ? state.claimWindow.slice(0, -1) : state.claimWindow.slice(-CLAIM_MEMORY);
      return {
        myCards: me.cards, myCoins: me.coins,
        otherPlayers: state.players.flatMap((p, playerIndex) => playerIndex === seat ? [] : [{
          playerIndex, coins: p.coins, alive: p.alive, cardCount: p.cards.filter(c => !c.revealed).length,
          revealedCards: p.cards.filter(c => c.revealed).map(c => c.role),
        }]),
        currentPlayer, phase, pendingAction, pendingBlock, mustLoseInfluence, winner, lastAction,
        exchangeOptions: phase === "exchange" && seat === currentPlayer ? state.exchangeCards : null,
        recentClaims: history.filter((claim): claim is Claim => claim !== null),
      };
    },
    legalMoves: ({ view }) => menu(view),
  },
  moves: {
    income: publicMove(({ state }) =>
      advance(coins(state, state.currentPlayer, 1), `Player ${state.currentPlayer} takes income (1 coin)`)),
    foreign_aid: publicMove(({ state }) => ({
      ...state, phase: "block", pendingAction: { type: "foreign_aid", player: state.currentPlayer },
      lastAction: `Player ${state.currentPlayer} attempts foreign aid`,
    })),
    coup: publicMove<CoupMoves["coup"]>(({ state }, { target }) =>
      attack(coins(state, state.currentPlayer, -COUP_COST), target, `Player ${state.currentPlayer} coups player ${target}`)),
    tax: publicMove(({ state }) => ({
      ...state, phase: "challenge", pendingAction: { type: "tax", player: state.currentPlayer, claimedRole: CLAIMS.tax },
      lastAction: `Player ${state.currentPlayer} claims Duke, takes tax`,
    })),
    assassinate: publicMove<CoupMoves["assassinate"]>(({ state }, { target }) => ({
      ...coins(state, state.currentPlayer, -ASSASSINATE_COST), phase: "challenge",
      pendingAction: { type: "assassinate", player: state.currentPlayer, target, claimedRole: CLAIMS.assassinate },
      lastAction: `Player ${state.currentPlayer} claims Assassin, targets ${target}`,
    })),
    steal: publicMove<CoupMoves["steal"]>(({ state }, { target }) => ({
      ...state, phase: "challenge",
      pendingAction: { type: "steal", player: state.currentPlayer, target, claimedRole: CLAIMS.steal },
      lastAction: `Player ${state.currentPlayer} claims Captain, steals from ${target}`,
    })),
    exchange: publicMove(({ state }) => ({
      ...state, phase: "challenge",
      pendingAction: { type: "exchange", player: state.currentPlayer, claimedRole: CLAIMS.exchange },
      lastAction: `Player ${state.currentPlayer} claims Ambassador, exchanges`,
    })),
    block: publicMove<CoupMoves["block"]>(({ state, player }, { role }) => ({
      ...state, phase: "block_challenge", pendingBlock: { player: seatIndex(player), claimedRole: role },
      lastAction: `Player ${seatIndex(player)} blocks with ${role}`,
    })),
    challenge: publicMove(challenge),
    pass: publicMove(({ state }) => state.phase === "block_challenge"
      ? advance(state, "Block successful - action cancelled")
      : resolveAction(state, state.phase === "challenge")),
    lose: { apply: ({ state }, { index }) => lose(state, index) },
    keep: {
      apply({ state, random }, { indices }) {
        const options = state.exchangeCards!;
        const kept = indices.map(i => options[i]);
        const returned = options.filter((_, i) => !indices.includes(i));
        let next = 0;
        const cards = state.players[state.currentPlayer].cards.map(card =>
          card.revealed ? card : { role: kept[next++], revealed: false });
        return advance({
          ...hand(state, state.currentPlayer, cards), exchangeCards: null,
          deck: shuffle([...state.deck, ...returned], random),
        }, "Exchange complete");
      },
    },
  },
  rules: [{
    name: "last-standing",
    resolve({ state, move }) {
      if (move.type !== "lose" || state.winner !== null || state.players.filter(p => p.alive).length !== 1) return;
      return { ...state, phase: "complete", winner: state.players.findIndex(p => p.alive) };
    },
  }],
});
