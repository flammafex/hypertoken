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
  defineGame, type DeepReadonly, type GameInstance, type GameMove, type GameRandom, type MoveDefinition,
} from "hypertoken-monorepo";
import {
  countCard, handTotal, rank, settleSideBet, sideBetCatalog, type CountingSystem, type SideBet, type SideBetResult, type SideBets,
} from "./BlackjackCards.js";

export type BlackjackMoves = {
  hit: void; stand: void; double: void; split: void; surrender: void; insurance: void; decline: void;
};
export type BlackjackAction = keyof BlackjackMoves;
export type BlackjackResult = "agent" | "agent-blackjack" | "dealer" | "push" | "surrender";

export interface BlackjackWager {
  /** A zero bet sits out this round. */
  bet: number;
  sideBets?: SideBets;
}
interface Rules {
  numDecks: number;
  minBet: number;
  maxBet: number;
  variant: "american" | "european";
  dealerHitsSoft17: boolean;
  allowEarlySurrender: boolean;
  allowLateSurrender: boolean;
  resplitAces: boolean;
  maxHands: number;
  offeredSideBets: readonly SideBet[];
  burn: boolean;
  countingSystem: CountingSystem;
  /** Deal the dealer into each pass, as at the full browser table. */
  interleaved: boolean;
  /** Deferred tables offer insurance alongside play and check naturals at showdown. */
  peek: "standard" | "deferred";
  hitNatural: boolean;
}
interface Continuation {
  round: number;
  shoe: string;
  runningCount: number;
}
export interface BlackjackConfig extends Partial<Rules> {
  players?: readonly (BlackjackWager & { name: string; bankroll: number })[];
  /** Host-only. Use nextBlackjackRound to carry forward a settled shoe. */
  continuation?: Continuation;
}
export interface BlackjackHand {
  cards: number[];
  bet: number;
  returned: number;
  stood: boolean;
  result: BlackjackResult | null;
}
interface Seat {
  name: string;
  hands: BlackjackHand[];
  current: number;
  lastAction: BlackjackAction | null;
}
interface Player extends Seat {
  opening: number;
  openingBet: number;
  bankroll: number;
  insurance: number;
  initial: number[];
  sideBets: SideBets;
  sideResults: Partial<Record<SideBet, SideBetResult>>;
}
interface Table {
  rules: Rules;
  round: number;
  phase: "early" | "insurance" | "play" | "finished";
  turn: number;
  dealer: number[];
  revealed: boolean;
}
export interface BlackjackState extends Table {
  players: Player[];
  shoe: string;
  runningCount: number;
  holeInShoe: boolean;
}
export interface BlackjackView extends Table {
  players: Seat[];
  seat: number;
  /** Other players' wallets and side bets, like the shoe, stay with the host. */
  me: Player | null;
  remaining: number;
  runningCount: number;
  trueCount: number;
}
export type BlackjackMatch = GameInstance<BlackjackState, BlackjackMoves, BlackjackView>;
type Position = DeepReadonly<BlackjackState>;
type View = DeepReadonly<BlackjackView>;
const dealerName = "Dealer";

const defaults: Rules = {
  numDecks: 6, minBet: 5, maxBet: 500, variant: "american", dealerHitsSoft17: false,
  allowEarlySurrender: false, allowLateSurrender: false, resplitAces: true, maxHands: 4,
  offeredSideBets: [], burn: false, countingSystem: "hilo", interleaved: false, peek: "standard", hitNatural: false,
};

function money(value: number, unit = 1) {
  return typeof value === "number" && value >= 0 && value <= 1e12 && Number.isSafeInteger(value * unit);
}

function checkRules(rules: Rules) {
  const { numDecks, minBet, maxBet, maxHands, offeredSideBets, variant, peek } = rules;
  if (!Number.isInteger(numDecks) || numDecks < 1 || numDecks > 8 ||
      !Number.isInteger(maxHands) || maxHands < 1 || maxHands > 4 ||
      !money(minBet, 2) || minBet <= 0 || !money(maxBet, 2) || minBet > maxBet ||
      !["american", "european"].includes(variant) || !["standard", "deferred"].includes(peek) ||
      !["hilo", "ko", "redseven", "wonghalves"].includes(rules.countingSystem) ||
      !Array.isArray(offeredSideBets) || new Set(offeredSideBets).size !== offeredSideBets.length ||
      offeredSideBets.some(id => typeof id !== "string" || !Object.hasOwn(sideBetCatalog, id))) {
    throw new RangeError("Invalid Blackjack table rules");
  }
  for (const key of Object.keys(defaults) as (keyof Rules)[]) {
    if (typeof rules[key] !== typeof defaults[key]) throw new TypeError(`Invalid table option: ${key}`);
  }
}

function player({ name, bankroll, bet, sideBets = {} }: NonNullable<BlackjackConfig["players"]>[number], rules: Rules): Player {
  if (typeof name !== "string" || !name.trim() || name === dealerName || name === "__proto__") {
    throw new TypeError("Invalid Blackjack player name");
  }
  if (!money(bankroll, 4) || !money(bet, 2) || (bet && (bet < rules.minBet || bet > rules.maxBet))) {
    throw new RangeError("Invalid bankroll or bet outside table limits");
  }
  if (!sideBets || typeof sideBets !== "object" || Array.isArray(sideBets)) throw new TypeError("Invalid side bets");
  let cost = bet;
  for (const [key, amount] of Object.entries(sideBets)) {
    const id = key as SideBet;
    if (!bet || !rules.offeredSideBets.includes(id) || !money(amount) || amount < 5 ||
        amount > sideBetCatalog[id].max || (id === "busterBlackjack" && amount > bet)) {
      throw new RangeError(`Invalid or unavailable side bet: ${id}`);
    }
    cost += amount;
  }
  if (cost > bankroll) throw new RangeError("Insufficient funds for wagers");
  return {
    name, opening: bankroll, openingBet: bet, bankroll: bankroll - cost, insurance: 0, initial: [], sideBets, sideResults: {},
    hands: bet ? [{ cards: [], bet, returned: 0, stood: false, result: null }] : [], current: 0, lastAction: null,
  };
}

// One character per card keeps a six-deck shoe compact in snapshots and records.
const deck = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function shuffled(rules: Rules, random: GameRandom) {
  const cards = deck.repeat(rules.numDecks).split("");
  // Match the original Stack's Fisher–Yates and draw-from-end order.
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(random.next() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  if (rules.burn) cards.pop();
  return cards.join("");
}

function draw(s: BlackjackState, random: GameRandom, hidden = false) {
  // A very long full-table round can run beyond the cut card. Only the
  // replacement shoe contributes to the count once it is in play.
  if (!s.shoe.length) {
    s.shoe = shuffled(s.rules, random);
    s.runningCount = 0;
    s.holeInShoe = false;
  }
  const card = deck.indexOf(s.shoe.slice(-1));
  s.shoe = s.shoe.slice(0, -1);
  if (hidden) s.holeInShoe = true;
  else s.runningCount += countCard(card, s.rules.countingSystem);
  return card;
}

function sidePayouts(s: BlackjackState, phase: SideBetResult["settlementPhase"]) {
  const up = s.dealer[s.rules.variant === "american" ? 1 : 0];
  for (const p of s.players) {
    for (const id of Object.keys(p.sideBets) as SideBet[]) {
      if (sideBetCatalog[id].phase !== phase) continue;
      const result = settleSideBet(id, p.sideBets[id]!, p.initial, up, s.dealer);
      p.sideResults[id] = result;
      p.bankroll += result.totalReturn;
    }
  }
}

function outcome(hand: BlackjackHand, dealer: ReturnType<typeof handTotal>, naturalEligible: boolean): BlackjackResult {
  if (hand.result === "surrender") return "surrender";
  const total = handTotal(hand.cards);
  if (naturalEligible && total.blackjack) return dealer.blackjack ? "push" : "agent-blackjack";
  if (total.busted || dealer.blackjack) return "dealer";
  if (dealer.busted || total.value > dealer.value) return "agent";
  return total.value === dealer.value ? "push" : "dealer";
}

function settle(s: BlackjackState, random: GameRandom) {
  const live = s.players.filter(p => p.hands.length && p.hands[0].result !== "surrender");
  const buster = s.players.some(p => p.sideBets.busterBlackjack);
  const compare = live.some(p => p.hands.some(hand => {
    const total = handTotal(hand.cards);
    return !total.busted && (p.hands.length > 1 || !total.blackjack);
  }));
  // A dealer-dependent side wager may need the dealer even after every player
  // busts. A lone natural needs a comparison, not a dealer drawing loop.
  s.revealed = live.length > 0 || buster || s.players.some(p => p.sideBets.luckyLadies || p.insurance);
  if (s.revealed && s.holeInShoe) s.runningCount += countCard(s.dealer[0], s.rules.countingSystem);
  if (s.revealed && s.rules.variant === "european") s.dealer.push(draw(s, random));
  let dealer = handTotal(s.dealer);
  if (buster || compare || (live.length && s.rules.peek === "deferred")) {
    while (dealer.value < 17 || (dealer.value === 17 && dealer.soft && s.rules.dealerHitsSoft17)) {
      s.dealer.push(draw(s, random));
      dealer = handTotal(s.dealer);
    }
  }
  for (const p of s.players) {
    if (dealer.blackjack) p.bankroll += p.insurance * 3;
    for (const hand of p.hands) {
      // The historical training tables pay two-card 21 even after a split.
      hand.result = outcome(hand, dealer, p.hands.length === 1 || s.rules.peek === "deferred");
      hand.returned = hand.bet * { "agent-blackjack": 2.5, agent: 2, push: 1, dealer: 0, surrender: 0.5 }[hand.result];
      p.bankroll += hand.returned;
    }
    p.current = 0;
  }
  sidePayouts(s, "dealer-completion");
  s.phase = "finished";
  s.turn = -1;
}

function available(p: Player, s: BlackjackState): boolean {
  if (!p.hands.length || p.hands[0].result === "surrender") return false;
  const natural = handTotal(p.initial).blackjack;
  if (s.phase === "early") return !natural;
  if (s.phase === "insurance") return p.bankroll >= p.hands[0].bet / 2;
  return s.rules.peek === "deferred" || !natural;
}

/** Finish each optional window for the entire table before the dealer peeks. */
function advance(s: BlackjackState, random: GameRandom) {
  while (true) {
    while (++s.turn < s.players.length) {
      if (available(s.players[s.turn], s)) return;
    }
    if (s.phase === "play") return settle(s, random);
    s.turn = -1;
    if (s.phase === "early" && s.rules.variant === "american" && rank(s.dealer[1]) === "A") {
      s.phase = "insurance";
    } else {
      if (s.rules.peek === "standard" && handTotal(s.dealer).blackjack) return settle(s, random);
      s.phase = "play";
    }
  }
}

function deal({ players = [{ name: "Player", bankroll: 1000, bet: 10 }], continuation, ...options }: BlackjackConfig,
              random: GameRandom): BlackjackState {
  // Don't spread arbitrary host configuration into the public table rules.
  const rules = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof Rules)[]) {
    if (options[key] !== undefined) Object.assign(rules, { [key]: options[key] });
  }
  checkRules(rules);
  if (!Array.isArray(players) || players.length < 1 || players.length > 6 ||
      new Set(players.map(p => p.name)).size !== players.length || !players.some(p => p.bet > 0)) {
    throw new RangeError("Expected one to six distinct players and at least one bet");
  }
  if (continuation !== undefined) {
    if (!continuation || typeof continuation !== "object") throw new RangeError("Invalid Blackjack shoe continuation");
    const { round, shoe, runningCount } = continuation;
    if (!Number.isSafeInteger(round) || round < 2 || typeof runningCount !== "number" ||
        !Number.isSafeInteger(runningCount * 2) || Math.abs(runningCount) > rules.numDecks * 52 ||
        (shoe === "" && runningCount !== 0) ||
        typeof shoe !== "string" || /[^A-Za-z]/.test(shoe) || shoe.length > rules.numDecks * 52 ||
        (shoe.length > 0 && shoe.length < players.filter(p => p.bet).length * 2 + 2) ||
        Array.from(deck).some(code => shoe.split(code).length - 1 > rules.numDecks)) {
      throw new RangeError("Invalid Blackjack shoe continuation");
    }
  }
  const s: BlackjackState = {
    rules, round: continuation?.round ?? 1, players: players.map(p => player(p, rules)),
    shoe: continuation?.shoe || shuffled(rules, random), runningCount: continuation?.runningCount ?? 0, holeInShoe: false,
    dealer: [], revealed: false, phase: "early", turn: -1,
  };
  for (let pass = 0; pass < 2; pass++) {
    for (const p of s.players) if (p.hands.length) p.hands[0].cards.push(draw(s, random));
    if (rules.interleaved && (pass === 1 || rules.variant === "american")) s.dealer.push(draw(s, random, pass === 0));
  }
  if (!rules.interleaved) {
    if (rules.variant === "american") s.dealer.push(draw(s, random, true));
    s.dealer.push(draw(s, random));
  }
  for (const p of s.players) if (p.hands.length) p.initial = [...p.hands[0].cards];
  sidePayouts(s, "initial-deal");
  if (rules.peek === "deferred") s.phase = "play";
  else if (!rules.allowEarlySurrender) s.turn = s.players.length;
  advance(s, random);
  return s;
}

function visibleDealer(s: Position) {
  return s.revealed || s.rules.variant === "european" ? s.dealer : s.dealer.slice(1);
}

/** One record per round. Only the host carries remaining cards across the boundary. */
export function nextBlackjackRound(s: Position, wagers?: readonly BlackjackWager[]): BlackjackConfig {
  if (s.phase !== "finished") throw new Error("Finish the round before dealing again");
  if (wagers && wagers.length !== s.players.length) throw new RangeError("Expected one wager per seat");
  const cut = Math.max(8 * s.players.length + 6, Math.min(78, s.rules.numDecks * 13));
  const fresh = s.shoe.length <= cut;
  return {
    ...s.rules,
    players: s.players.map((p, i) => ({
      ...wagers?.[i], name: p.name, bankroll: p.bankroll,
      bet: wagers?.[i]?.bet ?? (p.bankroll >= s.rules.minBet ? Math.min(p.openingBet, Math.floor(p.bankroll * 2) / 2) : 0),
    })),
    continuation: { round: s.round + 1, shoe: fresh ? "" : s.shoe, runningCount: fresh ? 0 : s.runningCount },
  };
}

function splitAces(p: DeepReadonly<Player>, rules: DeepReadonly<Rules>) {
  return rules.peek === "standard" && p.hands.length > 1 && rank(p.initial[0]) === "A";
}

function canSplit(p: DeepReadonly<Player>, rules: DeepReadonly<Rules>) {
  const { cards, bet } = p.hands[p.current];
  return cards.length === 2 && p.bankroll >= bet && p.hands.length < rules.maxHands &&
    rank(cards[0]) === rank(cards[1]) && (p.hands.length === 1 || rules.resplitAces || rank(cards[0]) !== "A");
}

function legal(view: View): GameMove<BlackjackMoves>[] {
  const { phase, rules, me } = view;
  if (!me || phase === "finished") return [];
  if (phase === "early") return [{ type: "surrender" }, { type: "decline" }];
  if (phase === "insurance") return [{ type: "insurance" }, { type: "decline" }];
  if (splitAces(me, rules)) return [{ type: "stand" }, { type: "split" }];
  const { cards, bet } = me.hands[me.current];
  const moves: GameMove<BlackjackMoves>[] = [];
  const natural = handTotal(cards).blackjack;
  if (!natural || rules.hitNatural) moves.push({ type: "hit" });
  moves.push({ type: "stand" });
  if (cards.length === 2) {
    if (me.bankroll >= bet && (!natural || rules.peek === "deferred")) moves.push({ type: "double" });
    if (canSplit(me, rules)) moves.push({ type: "split" });
    if (me.hands.length === 1 && rules.allowLateSurrender && (!natural || rules.peek === "deferred")) {
      moves.push({ type: "surrender" });
    }
    if (rules.peek === "deferred" && rules.variant === "american" && !me.lastAction &&
        rank(view.dealer[0]) === "A" && me.bankroll >= bet / 2) moves.push({ type: "insurance" });
  }
  return moves;
}

function action(type: BlackjackAction): MoveDefinition<BlackjackState, void> {
  return {
    apply({ state, random }) {
      // Mutate only this decision's detached draft. The framework commits
      // the draw, all wagers, dealer completion and payouts together.
      const s = structuredClone(state) as BlackjackState;
      const p = s.players[s.turn];
      const hand = p.hands[p.current];
      p.lastAction = type;
      switch (type) {
        case "decline": break;
        case "insurance":
          p.insurance = hand.bet / 2;
          p.bankroll -= p.insurance;
          if (s.phase === "play") {
            if (handTotal(s.dealer).blackjack) settle(s, random);
            return s;
          }
          break;
        case "surrender":
          hand.result = "surrender";
          break;
        case "split": {
          p.bankroll -= hand.bet;
          const second = hand.cards.pop()!;
          const split = { cards: [second], bet: hand.bet, returned: 0, stood: false, result: null };
          p.hands.push(split);
          hand.cards.push(draw(s, random));
          split.cards.push(draw(s, random));
          if (!splitAces(p, s.rules) || canSplit(p, s.rules)) return s;
          hand.stood = true;
          break;
        }
        case "double":
          p.bankroll -= hand.bet;
          hand.bet *= 2;
          hand.cards.push(draw(s, random));
          hand.stood = true;
          break;
        case "hit":
          hand.cards.push(draw(s, random));
          if (!handTotal(hand.cards).busted) return s;
          break;
        case "stand":
          hand.stood = true;
          break;
      }
      // Split aces receive one card each. Pause only at a legal re-split.
      while (s.phase === "play" && p.current + 1 < p.hands.length) {
        p.current++;
        if (!splitAces(p, s.rules) || canSplit(p, s.rules)) return s;
        p.hands[p.current].stood = true;
      }
      advance(s, random);
      return s;
    },
  };
}

export const blackjack = defineGame<BlackjackState, BlackjackMoves, BlackjackConfig, BlackjackView>({
  id: "blackjack",
  setup: (options, { random }) => deal(options, random),
  moves: {
    hit: action("hit"), stand: action("stand"), double: action("double"), split: action("split"),
    surrender: action("surrender"), insurance: action("insurance"), decline: action("decline"),
  },
  observations: {
    players: s => [...s.players.map(p => p.name), dealerName],
    status(s) {
      if (s.phase !== "finished") return { phase: "playing", activePlayers: [s.players[s.turn].name] };
      const winners = s.players.filter(p => p.bankroll > p.opening).map(p => p.name);
      if (s.players.reduce((net, p) => net + p.opening - p.bankroll, 0) > 0) winners.push(dealerName);
      return { phase: "finished", winners };
    },
    view({ state: s, player }) {
      const seat = s.players.findIndex(p => p.name === player);
      const { runningCount } = s;
      const decks = s.shoe.length / 52;
      return {
        phase: s.phase, rules: s.rules, round: s.round, turn: s.turn, seat, me: s.players[seat] ?? null,
        players: s.players.map(({ name, hands, current, lastAction }) => ({ name, hands, current, lastAction })),
        dealer: visibleDealer(s), revealed: s.revealed, remaining: s.shoe.length,
        runningCount, trueCount: decks < 0.5 ? runningCount : runningCount / decks,
      };
    },
    legalMoves: ({ view }) => legal(view),
  },
});
