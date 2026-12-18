/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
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
  defineGame, type DeepReadonly, type GameInstance, type GameMove, type GameStatus, type MoveDefinition,
} from "hypertoken-monorepo";

export const SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
export type Suit = typeof SUITS[number];
export type Rank = typeof RANKS[number];
export interface Card {
  rank: Rank;
  suit: Suit;
  id: number;
  isJoker?: boolean;
}
export interface PointCard {
  card: Card;
  attachedJacks: Card[];
  controller: number;
}
export interface Permanent {
  card: Card;
  type: "eight" | "queen" | "king";
  stolenFromPlayer?: number;
}
interface Board {
  pointCards: PointCard[];
  permanents: Permanent[];
}
export interface PlayerState extends Board {
  hand: Card[];
}
export interface PendingOneOff {
  card: Card;
  player: number;
  target?: { cardId: number; type: "permanent" | "card" };
  targetPlayer?: number;
  counterChain: Card[];
}
export interface PendingRoyal {
  card: Card;
  player: number;
  type: "jack" | "queen" | "king";
  targetCardId?: number;
  destinationPlayer?: number;
  respondersRemaining: number[];
}
export type GamePhase = "play" | "counter" | "resolve_three" | "resolve_four" | "resolve_five_discard"
  | "resolve_seven" | "resolve_seven_choose" | "royal_response" | "complete";
export const CUTTLE_SEATS = { classic: 2, standard: 2, cutthroat: 3, team: 4 } as const;
export type CuttleVariant = keyof typeof CUTTLE_SEATS;
export interface CuttleConfig {
  variant?: CuttleVariant;
  handLimit?: number;
  /** A trusted host can supply a securely shuffled permutation, in draw-from-end order. */
  deckOrder?: number[];
}
interface Table {
  variant: CuttleVariant;
  handLimit: number;
  scrap: Card[];
  currentPlayer: number;
  phase: GamePhase;
  fiveDiscardPending: boolean;
  discardCount: number;
  discardingPlayer: number | null;
  skipTurnPlayers: number[];
  consecutivePasses: number;
  winner: number | null;
  isDraw: boolean;
  lastAction: string | null;
  turnNumber: number;
  pendingOneOff: PendingOneOff | null;
  pendingRoyal: PendingRoyal | null;
  sevenDrawnCard: Card | null;
  sevenRevealedCards: Card[] | null;
  frozenCardIds: number[];
}
export interface CuttleGameState extends Table {
  players: PlayerState[];
  deck: Card[];
  glassesPeekTargets: number[];
}
export interface CuttleView extends Table {
  seat: number;
  decisionPlayer: number | null;
  players: (Board & { hand: Card[] | null; handSize: number; points: number; goal: number })[];
  deckSize: number;
  glassesTargetPlayer: number | null;
  winningTeam: number | null;
}

type CardPlay = { cardId: number };
type Transfer = CardPlay & { targetId: number; destination?: number };
export interface CuttleMoves {
  draw: void;
  pass: void;
  point: CardPlay;
  oneoff: CardPlay & Pick<PendingOneOff, "target" | "targetPlayer">;
  permanent: CardPlay & { targetId?: number; destination?: number };
  joker: Transfer;
  scuttle: CardPlay & { targetId: number };
  counter: CardPlay;
  choose: CardPlay;
  discard: CardPlay;
  five_discard: CardPlay;
  scrap_seven: CardPlay | void;
  peek: { targetPlayer: number };
  nine_response: CardPlay;
}
export type CuttleMove = GameMove<CuttleMoves>;
export type CuttleMatch = GameInstance<CuttleGameState, CuttleMoves, CuttleView>;
type Position = DeepReadonly<CuttleGameState>;
type View = DeepReadonly<CuttleView>;
export const seatId = (seat: number) => `player_${seat}`;
const seatNumber = (id: string) => Number(id.slice("player_".length));
const rankValue = (card: Card) => RANKS.indexOf(card.rank) + 1;
export const cardName = (card: Card) => card.isJoker ? "Joker" : `${card.rank}${card.suit[0].toUpperCase()}`;

export function cuttleDeckSize(variant: CuttleVariant): number {
  return CUTTLE_SEATS[variant] > 2 ? 54 : 52;
}

function deal({ variant = "classic", handLimit, deckOrder }: CuttleConfig, seed: number): CuttleGameState {
  if (!Object.hasOwn(CUTTLE_SEATS, variant)) throw new TypeError("Unknown Cuttle variant");
  const count = CUTTLE_SEATS[variant];
  const limit = handLimit ?? (count === 2 ? 8 : 7);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid hand limit");
  const cards: Card[] = SUITS.flatMap((suit, i) => RANKS.map((rank, j) => ({ suit, rank, id: i * 13 + j })));
  if (count > 2) {
    cards.push({ rank: "A", suit: "hearts", id: 52, isJoker: true }, { rank: "A", suit: "spades", id: 53, isJoker: true });
  }
  let deck = cards;
  if (deckOrder !== undefined) {
    if (!Array.isArray(deckOrder) || deckOrder.length !== cards.length || new Set(deckOrder).size !== cards.length ||
        deckOrder.some(id => !Number.isInteger(id) || !cards[id])) throw new RangeError("Invalid deck permutation");
    deck = deckOrder.map(id => cards[id]);
  } else {
    // Historical seed-to-deal mapping. All subsequent draws consume the stored deck.
    for (let i = deck.length - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const j = Math.min(i, Math.floor(seed / 0x7fffffff * (i + 1)));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
  }
  const players = Array.from({ length: count }, (): PlayerState => ({ hand: [], pointCards: [], permanents: [] }));
  if (count === 2) {
    for (let i = 0; i < 11; i++) players[i < 5 ? 1 : 0].hand.push(deck.pop()!);
  } else {
    for (let i = 0; i < count * 5; i++) players[i % count].hand.push(deck.pop()!);
  }
  return {
    variant, handLimit: limit, players, deck, scrap: [], phase: "play", currentPlayer: 1, turnNumber: 0,
    pendingOneOff: null, pendingRoyal: null, sevenDrawnCard: null, sevenRevealedCards: null,
    fiveDiscardPending: false, discardCount: 0, discardingPlayer: null, skipTurnPlayers: [],
    frozenCardIds: [], glassesPeekTargets: players.map(() => -1), consecutivePasses: 0,
    winner: null, isDraw: false, lastAction: null,
  };
}

const goals = {
  classic: [21, 14, 10, 7, 5], standard: [21, 14, 10, 5, 0],
  cutthroat: [14, 9, 5, 0], team: [21, 14, 10, 5, 0],
};
function score({ variant, players }: Position, seat: number) {
  let points = 0;
  for (const p of players) {
    for (const pc of p.pointCards) if (pc.controller === seat) points += rankValue(pc.card);
  }
  const kings = players[seat].permanents.filter(p => p.type === "king").length;
  return { points, goal: goals[variant][kings] ?? 0 };
}

/** The main decision has priority over optional, out-of-turn Glasses peeks. */
function decisionSeats({ phase, currentPlayer, pendingOneOff, pendingRoyal, players, discardingPlayer }: Position | View) {
  if (phase === "royal_response") return pendingRoyal!.respondersRemaining;
  if (phase === "resolve_four") return [discardingPlayer!];
  if (phase !== "counter") return [currentPlayer];
  const { player, target, targetPlayer, counterChain } = pendingOneOff!;
  if (counterChain.length % 2) return [player];
  if (targetPlayer !== undefined) return [targetPlayer];
  if (target) {
    for (const [i, p] of players.entries()) {
      if (p.permanents.some(perm => perm.card.id === target.cardId)) return [i];
      for (const pc of p.pointCards) {
        if (pc.attachedJacks.some(j => j.id === target.cardId)) return [pc.controller];
      }
    }
  }
  return [(player + 1) % players.length];
}

function canPeek(state: Position | View, seat: number) {
  return state.variant === "cutthroat" && seat !== state.currentPlayer &&
    state.players[seat].permanents.some(p => p.type === "eight");
}
function status(state: Position): GameStatus {
  if (state.phase === "complete") {
    const { winner, variant } = state;
    const winners = state.players.flatMap((_, i) => winner !== null &&
      (winner === i || (variant === "team" && i % 2 === winner % 2)) ? [seatId(i)] : []);
    return { phase: "finished", winners };
  }
  const active = new Set(decisionSeats(state));
  state.players.forEach((_, i) => { if (canPeek(state, i)) active.add(i); });
  return { phase: "playing", activePlayers: Array.from(active, seatId) };
}

// Both spectators and players use the same allowlist. The host schedule and
// other seats' response eligibility never enter a menu or a public message.
function project(state: Position, seat: number): View {
  const glasses = state.players[seat]?.permanents.some(p => p.type === "eight");
  const target = state.glassesPeekTargets[seat];
  const glassesTargetPlayer = glasses && state.variant === "cutthroat"
    ? target >= 0 ? target : seat === 0 ? 1 : 0
    : null;
  const { variant, currentPlayer, phase, pendingRoyal, winner } = state;
  return {
    seat, variant, handLimit: state.handLimit, currentPlayer, phase, turnNumber: state.turnNumber,
    decisionPlayer: phase === "complete" ? null : phase === "royal_response"
      ? pendingRoyal?.respondersRemaining.includes(seat) ? seat : null
      : decisionSeats(state)[0],
    players: state.players.map(({ hand, pointCards, permanents }, i) => ({
      hand: i === seat || (glasses && (variant !== "cutthroat" || i === glassesTargetPlayer)) ? hand : null,
      handSize: hand.length, pointCards, permanents, ...score(state, i),
    })),
    deckSize: state.deck.length, glassesTargetPlayer, scrap: state.scrap,
    pendingOneOff: state.pendingOneOff,
    pendingRoyal: pendingRoyal && {
      ...pendingRoyal, respondersRemaining: pendingRoyal.respondersRemaining.filter(i => i === seat),
    },
    sevenDrawnCard: currentPlayer === seat && phase === "resolve_seven" ? state.sevenDrawnCard : null,
    sevenRevealedCards: currentPlayer === seat && phase === "resolve_seven_choose" ? state.sevenRevealedCards : null,
    frozenCardIds: state.frozenCardIds.filter(id => state.players[seat]?.hand.some(card => card.id === id)),
    fiveDiscardPending: state.fiveDiscardPending, discardCount: state.discardCount, discardingPlayer: state.discardingPlayer,
    skipTurnPlayers: state.skipTurnPlayers, consecutivePasses: state.consecutivePasses,
    lastAction: state.lastAction, winner, isDraw: state.isDraw,
    winningTeam: variant === "team" && winner !== null ? winner % 2 : null,
  };
}

export function cuttleSpectator(state: Position): View {
  return project(state, -1);
}

/** Enumerate once for a hand card or a forced play from Seven. */
function cardPlays(view: View, card: Card, seven: boolean, moves: CuttleMove[]) {
  const { players, seat, variant, deckSize } = view;
  const cardId = card.id;
  const team = variant === "team";
  const exposed = (owner: number, id: number) =>
    !players[owner].permanents.some(p => p.type === "queen" && p.card.id !== id);
  function transfers(type: "permanent" | "joker", targetId: number, owner: number) {
    if (!team) moves.push({ type, payload: { cardId, targetId } });
    else players.forEach((_, destination) => {
      if (destination !== owner) moves.push({ type, payload: { cardId, targetId, destination } });
    });
  }
  const point = !card.isJoker && rankValue(card) <= 10;
  if (point) moves.push({ type: "point", payload: { cardId } });
  const oneoff = () => moves.push({ type: "oneoff", payload: { cardId } });
  if (card.isJoker || card.rank === "2" || card.rank === "9") {
    const target = (owner: number, id: number) => {
      if (!exposed(owner, id)) return;
      if (card.isJoker) {
        if (owner !== seat) transfers("joker", id, owner);
      } else {
        const type = card.rank === "2" ? "permanent" : "card";
        moves.push({ type: "oneoff", payload: { cardId, target: { type, cardId: id } } });
      }
    };
    const jacks = (p: View["players"][number], i: number) => {
      for (const pc of p.pointCards) pc.attachedJacks.forEach((jack, j) => target((i + j + 1) % 2, jack.id));
    };
    // Preserve policy order: Nines scan seat by seat, Twos and Jokers scan Jacks last.
    players.forEach((p, i) => {
      for (const perm of p.permanents) if (!card.isJoker || perm.type !== "eight") target(i, perm.card.id);
      if (card.rank === "9") jacks(p, i);
    });
    if (card.rank !== "9") players.forEach(jacks);
  } else switch (card.rank) {
    case "A": if (players.some(p => p.pointCards.length)) oneoff(); break;
    case "3": if (view.scrap.length) oneoff(); break;
    case "4":
      players.forEach((p, i) => {
        if (i === seat || !p.handSize) return;
        if (players.length === 2) oneoff();
        else moves.push({ type: "oneoff", payload: { cardId, targetPlayer: i } });
      });
      break;
    case "5": case "7": if (deckSize) oneoff(); break;
    case "6":
      if (players.some(p => p.permanents.length || p.pointCards.some(pc => pc.attachedJacks.length))) oneoff();
      break;
    case "8": case "Q": case "K": moves.push({ type: "permanent", payload: { cardId } }); break;
    case "J": {
      const targets = players.flatMap(p => p.pointCards);
      // Hand Jacks are ordered by controller. A Seven can also target one's own points.
      if (!seven) targets.sort((a, b) => a.controller - b.controller);
      for (const pc of targets) {
        if ((seven || team || pc.controller !== seat) && exposed(pc.controller, pc.card.id)) {
          transfers("permanent", pc.card.id, pc.controller);
        }
      }
      break;
    }
  }
  if (!point) return;
  const scuttle = (pc: View["players"][number]["pointCards"][number]) => {
    const diff = rankValue(card) - rankValue(pc.card);
    if (diff > 0 || (diff === 0 && SUITS.indexOf(card.suit) > SUITS.indexOf(pc.card.suit))) {
      moves.push({ type: "scuttle", payload: { cardId, targetId: pc.card.id } });
    }
  };
  players.forEach((p, i) => {
    for (const pc of p.pointCards) {
      if (pc.controller !== seat && (seven || pc.controller === i)) scuttle(pc);
    }
  });
  if (!seven) for (const pc of players[seat].pointCards) if (pc.controller !== seat) scuttle(pc);
}

function legalMoves(view: View): CuttleMove[] {
  const { seat, phase, players } = view;
  const hand = players[seat].hand!;
  const moves: CuttleMove[] = [];
  if (view.decisionPlayer === seat) switch (phase) {
    case "play":
      if (!view.deckSize) moves.push({ type: "pass" });
      else if (hand.length < view.handLimit) moves.push({ type: "draw" });
      for (const card of hand) if (!view.frozenCardIds.includes(card.id)) cardPlays(view, card, false, moves);
      break;
    case "counter": case "royal_response":
      for (const card of hand) {
        if (card.rank === (phase === "counter" ? "2" : "9")) {
          moves.push({ type: phase === "counter" ? "counter" : "nine_response", payload: { cardId: card.id } });
        }
      }
      moves.push({ type: "pass" });
      break;
    case "resolve_three": case "resolve_four": case "resolve_five_discard": {
      const type = phase === "resolve_three" ? "choose" : phase === "resolve_four" ? "discard" : "five_discard";
      for (const { id } of type === "choose" ? view.scrap : hand) moves.push({ type, payload: { cardId: id } });
      break;
    }
    case "resolve_seven": case "resolve_seven_choose": {
      const cards = view.sevenRevealedCards ?? [view.sevenDrawnCard!];
      for (const card of cards) cardPlays(view, card, true, moves);
      if (!moves.length) {
        if (cards.length === 1) moves.push({ type: "scrap_seven" });
        else for (const card of cards) moves.push({ type: "scrap_seven", payload: { cardId: card.id } });
      }
      break;
    }
  }
  if (canPeek(view, seat)) players.forEach((_, i) => {
    if (i !== seat) moves.push({ type: "peek", payload: { targetPlayer: i } });
  });
  return moves;
}

/** String vocabulary used by the browser, room clients and legacy policy labels. */
export function cuttleAction(move: CuttleMove, phase: GamePhase): string {
  if (move.type === "peek") return `peek:${move.payload.targetPlayer}`;
  if (!move.payload) return move.type;
  const seven = phase === "resolve_seven" || phase === "resolve_seven_choose";
  const verb = seven && move.type !== "scrap_seven" ? `seven_${move.type}` : move.type;
  const label = `${verb}:${move.payload.cardId}`;
  if (move.type === "oneoff") {
    const { target, targetPlayer } = move.payload;
    if (target) return `${label}:${target.type}:${target.cardId}`;
    if (targetPlayer !== undefined) return `${label}:target:${targetPlayer}`;
  }
  const p = move.payload;
  if ("targetId" in p) return `${label}:${p.targetId}` + ("destination" in p ? `:${p.destination}` : "");
  return label;
}

function take(cards: Card[], id: number) {
  const index = cards.findIndex(card => card.id === id);
  if (index < 0) throw new Error("Card not found");
  return cards.splice(index, 1)[0];
}

function advance(s: CuttleGameState) {
  s.phase = "play";
  s.turnNumber++;
  s.discardingPlayer = null;
  do {
    s.currentPlayer = (s.currentPlayer + 1) % s.players.length;
    const skipped = s.skipTurnPlayers.indexOf(s.currentPlayer);
    if (skipped === -1) break;
    s.skipTurnPlayers.splice(skipped, 1);
  } while (true);
  const { hand } = s.players[s.currentPlayer];
  s.frozenCardIds = s.frozenCardIds.filter(id => !hand.some(c => c.id === id));
}

function draw(s: CuttleGameState, player: number, count: number) {
  const drawn = Math.min(count, s.deck.length);
  for (let i = 0; i < drawn; i++) s.players[player].hand.push(s.deck.pop()!);
  return drawn;
}

/** Hand plays and both Seven variants share the same effects. */
function playCard(s: CuttleGameState, player: number, id: number) {
  if (s.sevenRevealedCards) {
    const card = take(s.sevenRevealedCards, id);
    s.deck.push(...s.sevenRevealedCards);
    s.sevenRevealedCards = null;
    return card;
  }
  if (s.sevenDrawnCard) {
    const card = s.sevenDrawnCard;
    s.sevenDrawnCard = null;
    return card;
  }
  return take(s.players[player].hand, id);
}

function putPermanent(s: CuttleGameState, player: number, card: Card, targetId?: number, destination = player) {
  if (card.rank === "J") {
    const pc = s.players.flatMap(p => p.pointCards).find(pc => pc.card.id === targetId)!;
    pc.attachedJacks.push(card);
    pc.controller = destination;
  } else {
    const type = card.rank === "8" ? "eight" : card.rank === "K" ? "king" : "queen";
    s.players[player].permanents.push({ card, type });
  }
  advance(s);
}

// Twos destroy, Nines bounce, Jokers transfer. A Jack is attached to the
// original point card even after its controller has changed.
function removePermanent(s: CuttleGameState, id: number, effect: "2" | "9" | "joker", destination?: number) {
  for (const [owner, p] of s.players.entries()) {
    const index = p.permanents.findIndex(perm => perm.card.id === id);
    if (index >= 0) {
      const { card, type } = p.permanents.splice(index, 1)[0];
      if (effect === "2") s.scrap.push(card);
      else if (effect === "9") p.hand.push(card);
      else s.players[destination!].permanents.push({ card, type, stolenFromPlayer: owner });
      return { owner, card };
    }
    for (const pc of p.pointCards) {
      const j = pc.attachedJacks.findIndex(jack => jack.id === id);
      if (j < 0) continue;
      const card = pc.attachedJacks.splice(j, 1)[0];
      if (effect === "2") s.scrap.push(card);
      else s.players[destination ?? (owner + j + 1) % 2].hand.push(card);
      // For a bounce/destruction use the same Jack rotation as targeting.
      // Subtracting a multiplayer seat from 1 could leave a negative controller.
      pc.controller = pc.attachedJacks.length % 2 === 0 ? owner
        : effect === "joker" ? (owner + 1) % s.players.length : (owner + 1) % 2;
      return { owner, card };
    }
  }
  throw new Error("Permanent not found");
}

function resolveCounter(s: CuttleGameState): string {
  const { card, counterChain, target, targetPlayer, player } = s.pendingOneOff!;
  s.pendingOneOff = null;
  s.scrap.push(card, ...counterChain);
  if (counterChain.length % 2) {
    advance(s);
    return "One-off was countered";
  }
  switch (card.rank) {
    case "A":
      for (const p of s.players) {
        for (const pc of p.pointCards) s.scrap.push(pc.card, ...pc.attachedJacks);
        p.pointCards = [];
      }
      advance(s);
      return "All point cards moved to scrap";
    case "2":
      removePermanent(s, target!.cardId, "2");
      advance(s);
      return "Permanent destroyed";
    case "3":
      s.phase = "resolve_three";
      return "Choose a card from scrap";
    case "4": {
      const opponent = targetPlayer ?? 1 - player;
      s.discardCount = Math.min(2, s.players[opponent].hand.length);
      if (!s.discardCount) {
        advance(s);
        return `Player ${opponent} has no cards to discard`;
      }
      s.discardingPlayer = opponent;
      s.phase = "resolve_four";
      return `Player ${opponent} must discard ${s.discardCount} cards`;
    }
    case "5": {
      if (s.variant !== "classic" && s.players[player].hand.length) {
        s.fiveDiscardPending = true;
        s.phase = "resolve_five_discard";
        return `Player ${player} must discard a card, then draws 3`;
      }
      const count = draw(s, player, s.variant === "classic" ? 2 : 3);
      advance(s);
      return `Player ${player} draws ${count} cards`;
    }
    case "6":
      for (const [i, p] of s.players.entries()) {
        for (const perm of p.permanents) s.scrap.push(perm.card);
        p.permanents = [];
        for (const pc of p.pointCards) {
          s.scrap.push(...pc.attachedJacks);
          pc.attachedJacks = [];
          pc.controller = i;
        }
      }
      advance(s);
      return "All permanents moved to scrap";
    case "7":
      if (s.variant !== "classic" && s.deck.length >= 2) {
        s.sevenRevealedCards = [s.deck.pop()!, s.deck.pop()!];
        s.phase = "resolve_seven_choose";
        return `Player ${player} looks at two cards from the deck and chooses one to play`;
      }
      s.sevenDrawnCard = s.deck.pop()!;
      s.phase = "resolve_seven";
      return `Player ${player} draws a card to play`;
    case "9": {
      const { owner } = removePermanent(s, target!.cardId, "9");
      if (s.variant !== "classic") s.frozenCardIds.push(target!.cardId);
      if (s.variant === "cutthroat" && owner !== player && !s.skipTurnPlayers.includes(owner)) s.skipTurnPlayers.push(owner);
      advance(s);
      return s.variant === "cutthroat" ? "Permanent returned to hand (frozen + owner skips next turn)"
        : s.variant === "classic" ? "Permanent returned to hand" : "Permanent returned to hand (frozen until next turn)";
    }
    default: throw new Error("Unknown one-off");
  }
}

function move<P>(apply: (draft: CuttleGameState, seat: number, payload: P) => string): MoveDefinition<CuttleGameState, P> {
  return {
    apply({ state, player }, payload) {
      const draft = structuredClone(state) as CuttleGameState;
      draft.lastAction = apply(draft, seatNumber(player), payload as P);
      return draft;
    },
  };
}

export const cuttle = defineGame<CuttleGameState, CuttleMoves, CuttleConfig, CuttleView>({
  id: "cuttle",
  setup: (options, { seed }) => deal(options, seed),
  observations: {
    players: state => state.players.map((_, i) => seatId(i)),
    status, privateTurns: true,
    view: ({ state, player }) => project(state, seatNumber(player)),
    legalMoves: ({ view }) => legalMoves(view),
  },
  moves: {
    peek: move((s, player, { targetPlayer }) => {
      s.glassesPeekTargets[player] = targetPlayer;
      return `Player ${player} looks through their Glasses`;
    }),
    draw: move((s, player) => {
      draw(s, player, 1);
      advance(s);
      return `Player ${player} draws a card`;
    }),
    pass: move((s, player) => {
      s.consecutivePasses++;
      if (s.phase === "counter") return resolveCounter(s);
      if (s.pendingRoyal) {
        const pending = s.pendingRoyal;
        pending.respondersRemaining = pending.respondersRemaining.filter(i => i !== player);
        if (pending.respondersRemaining.length) return "Waiting for a Royal response";
        s.pendingRoyal = null;
        putPermanent(s, pending.player, pending.card, pending.targetCardId, pending.destinationPlayer);
        return `No response - ${cardName(pending.card)} takes effect`;
      }
      if (s.consecutivePasses >= 3) {
        s.isDraw = true;
        s.phase = "complete";
        return "Game ends in a draw (3 consecutive passes)";
      }
      advance(s);
      return `Player ${player} passes`;
    }),
    point: move((s, player, { cardId }) => {
      const seven = s.phase !== "play";
      const card = playCard(s, player, cardId);
      s.players[player].pointCards.push({ card, attachedJacks: [], controller: player });
      advance(s);
      return `Player ${player} plays ${cardName(card)} ` + (seven ? "from 7" : `for ${rankValue(card)} points`);
    }),
    oneoff: move((s, player, { cardId, ...target }) => {
      const seven = s.phase !== "play";
      const card = playCard(s, player, cardId);
      s.pendingOneOff = { card, player, ...target, counterChain: [] };
      s.phase = "counter";
      return `Player ${player} plays ${cardName(card)} as one-off${seven ? " from 7" : ""}`;
    }),
    permanent: move((s, player, { cardId, targetId, destination }) => {
      const seven = s.phase !== "play";
      const card = playCard(s, player, cardId);
      const message = `Player ${player} plays ${cardName(card)}`;
      if (!seven && s.variant === "team" && card.rank !== "8") {
        const respondersRemaining = s.players.flatMap((p, i) =>
          i % 2 !== player % 2 && p.hand.some(c => c.rank === "9") ? [i] : []);
        if (respondersRemaining.length) {
          s.pendingRoyal = {
            card, player, respondersRemaining, type: card.rank === "J" ? "jack" : card.rank === "K" ? "king" : "queen",
            ...(card.rank === "J" && { targetCardId: targetId!, destinationPlayer: destination! }),
          };
          s.phase = "royal_response";
          return `${message} as Royal - opponents may respond`;
        }
      }
      putPermanent(s, player, card, targetId, destination);
      if (seven) return `${message} from 7`;
      if (card.rank !== "J") return `${message} as permanent`;
      return destination === undefined ? `${message} on point card` : `${message} to transfer point card to Player ${destination}`;
    }),
    scuttle: move((s, player, { cardId, targetId }) => {
      const seven = s.phase !== "play";
      const card = playCard(s, player, cardId);
      const points = s.players.find(p => p.pointCards.some(pc => pc.card.id === targetId))!.pointCards;
      const [pc] = points.splice(points.findIndex(pc => pc.card.id === targetId), 1);
      s.scrap.push(card, pc.card, ...pc.attachedJacks);
      advance(s);
      return seven ? `Player ${player} plays ${cardName(card)} from 7` : `Player ${player} scuttles with ${cardName(card)}`;
    }),
    joker: move((s, player, { cardId, targetId, destination = player }) => {
      const seven = s.phase !== "play";
      s.scrap.push(playCard(s, player, cardId));
      const { owner, card } = removePermanent(s, targetId, "joker", destination);
      advance(s);
      const message = `Player ${player} uses Joker${seven ? " from 7" : ""} to`;
      return destination === player ? `${message} steal ${cardName(card)} from Player ${owner}`
        : `${message} transfer ${cardName(card)} from Player ${owner} to Player ${destination}`;
    }),
    counter: move((s, player, { cardId }) => {
      const card = take(s.players[player].hand, cardId);
      s.pendingOneOff!.counterChain.push(card);
      return `Player ${player} counters with ${cardName(card)}`;
    }),
    choose: move((s, player, { cardId }) => {
      s.players[player].hand.push(take(s.scrap, cardId));
      advance(s);
      return `Player ${player} retrieves card from scrap`;
    }),
    discard: move((s, player, { cardId }) => {
      const card = take(s.players[player].hand, cardId);
      s.scrap.push(card);
      if (--s.discardCount) return `Player ${player} discards ${cardName(card)}`;
      advance(s);
      return `Player ${player} finishes discarding`;
    }),
    five_discard: move((s, player, { cardId }) => {
      const card = take(s.players[player].hand, cardId);
      s.scrap.push(card);
      const drawn = draw(s, player, Math.max(0, Math.min(3, s.handLimit - s.players[player].hand.length)));
      s.fiveDiscardPending = false;
      advance(s);
      return `Player ${player} discards ${cardName(card)}, draws ${drawn} cards`;
    }),
    scrap_seven: move((s, player, payload) => {
      s.scrap.push(playCard(s, player, payload?.cardId ?? s.sevenDrawnCard!.id));
      advance(s);
      return "Card scrapped (could not be played)";
    }),
    nine_response: move((s, player, { cardId }) => {
      const card = take(s.players[player].hand, cardId);
      s.scrap.push(card);
      const pending = s.pendingRoyal!;
      s.players[pending.player].hand.push(pending.card);
      s.pendingRoyal = null;
      advance(s);
      return `Player ${player} responds with ${cardName(card)} - Royal returned to Player ${pending.player}'s hand`;
    }),
  },
  rules: [{
    name: "reset-passes",
    resolve({ state, move }) {
      if (state.consecutivePasses && move.type !== "pass" && move.type !== "peek") return { ...state, consecutivePasses: 0 };
    },
  }, {
    name: "finish-game",
    resolve({ state }) {
      if (state.phase === "complete") return;
      if (state.consecutivePasses >= Math.max(3, state.players.length)) return { ...state, isDraw: true, phase: "complete" };
      for (const [winner] of state.players.entries()) {
        const { points, goal } = score(state, winner);
        if (points >= goal) return { ...state, winner, phase: "complete" };
      }
    },
  }],
});
