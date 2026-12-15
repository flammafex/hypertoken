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
  defineGame, type DeepReadonly, type GameInstance, type GameMove, type GameRandom,
} from "hypertoken-monorepo";

export const COLORS = ["red", "yellow", "green", "blue", "white"] as const;
export const NUMBERS = [1, 2, 3, 4, 5] as const;
export type Color = (typeof COLORS)[number];
export type CardNumber = (typeof NUMBERS)[number];
export const CARD_COUNTS = { 1: 3, 2: 2, 3: 2, 4: 2, 5: 1 } as const;
const MAX_INFO = 8;
const MAX_SCORE = 25;

export interface HanabiConfig {
  numPlayers?: number;
}

export interface HanabiCard {
  color: Color;
  number: CardNumber;
}

/** Exclusions are unique, in hint order, and survive JSON serialization. */
export interface CardKnowledge {
  color: Color | null;
  number: CardNumber | null;
  notColors: Color[];
  notNumbers: CardNumber[];
}

export interface PlayerHand {
  cards: HanabiCard[];
  knowledge: CardKnowledge[];
}

type Hint =
  | { targetPlayer: number; hintType: "color"; value: Color }
  | { targetPlayer: number; hintType: "number"; value: CardNumber };

export type HanabiMoves = {
  play: { cardIndex: number };
  discard: { cardIndex: number };
  hint: Hint;
};
export type HanabiMove = GameMove<HanabiMoves>;

interface Table {
  fireworks: Record<Color, number>;
  infoTokens: number;
  lifeTokens: number;
  currentPlayer: number;
  discardPile: HanabiCard[];
  score: number;
  scoreChange: number;
  gameOver: boolean;
  lastAction: ({ type: "hint" } & Hint) | { type: "play" | "discard"; cardIndex: number } | null;
  lastActionResult: string | null;
}

/** Host only. The next draw is the last card of the saved deck. */
export interface HanabiGameState extends Table {
  hands: PlayerHand[];
  deck: HanabiCard[];
  finalTurns: number;
}

export interface HanabiPlayerView extends Table {
  myKnowledge: CardKnowledge[];
  otherHands: { playerIndex: number; cards: HanabiCard[] }[];
  deckSize: number;
}

export type HanabiMatch = GameInstance<HanabiGameState, HanabiMoves, HanabiPlayerView>;
type Position = DeepReadonly<HanabiGameState>;

export function hanabiConfig({ numPlayers = 2 }: HanabiConfig) {
  if (!Number.isInteger(numPlayers) || numPlayers < 2 || numPlayers > 5) {
    throw new RangeError("Hanabi requires 2–5 players");
  }
  return { numPlayers, handSize: numPlayers < 4 ? 5 : 4 };
}

export function seatId(index: number): string {
  return `player_${index}`;
}

function unknownCard(): CardKnowledge {
  return { color: null, number: null, notColors: [], notNumbers: [] };
}

function dealDeck(random: GameRandom): HanabiCard[] {
  const deck = COLORS.flatMap(color => NUMBERS.flatMap(number =>
    Array.from({ length: CARD_COUNTS[number] }, () => ({ color, number }))));
  // The original shuffle scaled one word per swap. random.shuffle uses a
  // different integer mapping, which would change existing training seeds.
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random.next() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function advance(state: Position): Position {
  const perfect = state.score === MAX_SCORE;
  // In this game the last draw itself counts as the first of the final turns.
  let finalTurns = state.finalTurns;
  if (!state.deck.length && finalTurns < 0) finalTurns = state.hands.length;
  if (!perfect && finalTurns > 0) finalTurns--;
  if (perfect || finalTurns === 0) {
    const reason = perfect ? "Perfect score!" : "Deck exhausted";
    return { ...state, gameOver: true, finalTurns, lastActionResult: `Game over: ${reason}. Final score: ${state.score}` };
  }
  // A final misplay retains the reveal and advances the public turn marker.
  return {
    ...state, finalTurns, gameOver: state.lifeTokens === 0,
    currentPlayer: (state.currentPlayer + 1) % state.hands.length,
  };
}

function reveal(state: Position, type: "play" | "discard", cardIndex: number): Position {
  const hand = state.hands[state.currentPlayer];
  const cards = [...hand.cards];
  const knowledge = [...hand.knowledge];
  const [card] = cards.splice(cardIndex, 1);
  knowledge.splice(cardIndex, 1);
  const draw = state.deck.at(-1);
  if (draw) {
    cards.push(draw);
    knowledge.push(unknownCard());
  }
  const required = state.fireworks[card.color] + 1;
  const played = type === "play" && card.number === required;
  const discard = type === "discard";
  const label = `${card.color} ${card.number}`;
  return advance({
    ...state,
    hands: state.hands.map((other, i) => i === state.currentPlayer ? { cards, knowledge } : other),
    deck: state.deck.slice(0, -1),
    fireworks: played ? { ...state.fireworks, [card.color]: card.number } : state.fireworks,
    discardPile: played ? state.discardPile : [...state.discardPile, card],
    infoTokens: discard || (played && card.number === 5) ? Math.min(MAX_INFO, state.infoTokens + 1) : state.infoTokens,
    lifeTokens: played || discard ? state.lifeTokens : state.lifeTokens - 1,
    score: state.score + Number(played),
    scoreChange: Number(played),
    lastAction: { type, cardIndex },
    lastActionResult: discard ? `Discarded ${label}` : played ? `Played ${label}` : `Misplayed ${label} (needed ${required})`,
  });
}

function giveHint(state: Position, hint: Hint): Position {
  const { targetPlayer, hintType, value } = hint;
  const hand = state.hands[targetPlayer];
  const positions: number[] = [];
  const knowledge = hand.knowledge.map((known, i) => {
    if (hand.cards[i][hintType] === value) {
      positions.push(i + 1);
      return { ...known, [hintType]: value };
    }
    if (hintType === "color") {
      return known.notColors.includes(value) ? known : { ...known, notColors: [...known.notColors, value] };
    }
    return known.notNumbers.includes(value) ? known : { ...known, notNumbers: [...known.notNumbers, value] };
  });
  return advance({
    ...state,
    hands: state.hands.map((other, i) => i === targetPlayer ? { ...hand, knowledge } : other),
    infoTokens: state.infoTokens - 1,
    scoreChange: 0,
    lastAction: { type: "hint", ...hint },
    lastActionResult: `Hinted player ${targetPlayer}: ${value} at position(s) ${positions.join(", ")}`,
  });
}

export const hanabi = defineGame<HanabiGameState, HanabiMoves, HanabiConfig, HanabiPlayerView>({
  id: "hanabi",
  version: 1,
  setup(options, { random }) {
    const { numPlayers, handSize } = hanabiConfig(options);
    const deck = dealDeck(random);
    const hands = Array.from({ length: numPlayers }, () => ({
      cards: Array.from({ length: handSize }, () => deck.pop()!),
      knowledge: Array.from({ length: handSize }, unknownCard),
    }));
    return {
      hands, deck, fireworks: { red: 0, yellow: 0, green: 0, blue: 0, white: 0 },
      infoTokens: MAX_INFO, lifeTokens: 3, currentPlayer: 0, discardPile: [],
      score: 0, scoreChange: 0, gameOver: false, finalTurns: -1, lastAction: null, lastActionResult: null,
    };
  },
  observations: {
    players: state => state.hands.map((_, i) => seatId(i)),
    status: state => state.gameOver
      ? { phase: "finished", winners: state.score === MAX_SCORE ? state.hands.map((_, i) => seatId(i)) : [] }
      : { phase: "playing", activePlayers: [seatId(state.currentPlayer)] },
    view({ state, player }) {
      const me = state.hands.findIndex((_, i) => seatId(i) === player);
      return {
        myKnowledge: state.hands[me].knowledge,
        otherHands: state.hands.flatMap(({ cards }, playerIndex) => playerIndex === me ? [] : [{ playerIndex, cards }]),
        fireworks: state.fireworks, deckSize: state.deck.length, discardPile: state.discardPile,
        infoTokens: state.infoTokens, lifeTokens: state.lifeTokens, currentPlayer: state.currentPlayer,
        score: state.score, scoreChange: state.scoreChange, gameOver: state.gameOver,
        lastAction: state.lastAction, lastActionResult: state.lastActionResult,
      };
    },
    legalMoves({ view: { myKnowledge, otherHands, infoTokens } }) {
      const moves: HanabiMove[] = myKnowledge.map((_, cardIndex) => ({ type: "play", payload: { cardIndex } }));
      if (infoTokens < MAX_INFO) {
        myKnowledge.forEach((_, cardIndex) => moves.push({ type: "discard", payload: { cardIndex } }));
      }
      if (infoTokens > 0) {
        // Keep first occurrence order within each visible hand, colors first.
        for (const { cards, playerIndex: targetPlayer } of otherHands) {
          for (const value of new Set(cards.map(c => c.color))) {
            moves.push({ type: "hint", payload: { targetPlayer, hintType: "color", value } });
          }
          for (const value of new Set(cards.map(c => c.number))) {
            moves.push({ type: "hint", payload: { targetPlayer, hintType: "number", value } });
          }
        }
      }
      return moves;
    },
  },
  moves: {
    play: { apply: ({ state }, { cardIndex }) => reveal(state, "play", cardIndex) },
    discard: { apply: ({ state }, { cardIndex }) => reveal(state, "discard", cardIndex) },
    hint: { apply: ({ state }, hint) => giveHint(state, hint) },
  },
});
