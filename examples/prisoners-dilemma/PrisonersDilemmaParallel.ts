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

import type { GameBackend, RLPlayerOptions } from "hypertoken-monorepo";
import { SessionParallel } from "hypertoken-monorepo/rl";
import {
  pdConfig, pdPayoff, pdStatistics, prisonersDilemma,
  type PDConfig, type PDMoves, type PDPlayerView,
} from "./PrisonersDilemmaGame.js";

const action = (choice: string) => choice === "C" ? 0 : 1;

/** The same five features and round payoffs for one seat or a simultaneous episode. */
export function prisonersDilemmaRL(): RLPlayerOptions<PDPlayerView, PDMoves> {
  return {
    observationSize: 5, actionCount: 2,
    actionId: move => move.type === "cooperate" ? 0 : 1,
    encode({ view: { history, scores, maxRounds, payoffs, seat } }) {
      const values = Object.values(payoffs).flatMap(p => [p.p1, p.p2]);
      const low = Math.min(0, ...values) * maxRounds;
      const high = Math.max(0, ...values) * maxRounds;
      const score = (i: number) => high === low ? 0 : (scores[i] - low) / (high - low);
      const last = (moves: string) => moves.length ? action(moves[moves.length - 1]) : 0.5;
      return [
        last(history[seat]), last(history[1 - seat]), score(seat), score(1 - seat),
        history[0].length / maxRounds,
      ];
    },
    reward({ before, after: { view } }) {
      let points = 0;
      for (let i = before?.view.history[0].length ?? 0; i < view.history[0].length; i++) {
        const payoff = pdPayoff(view, i);
        points += view.seat === 0 ? payoff.p1 : payoff.p2;
      }
      return points;
    },
    info({ after: { view: { history, scores, seat } } }) {
      const round = history[0].length;
      if (!round) return {};
      return {
        round, myAction: action(history[seat][round - 1]), opponentAction: action(history[1 - seat][round - 1]),
        totalScore: scores[seat],
      };
    },
  };
}

export class PrisonersDilemmaParallel extends SessionParallel<PDPlayerView, PDMoves> {
  constructor({ seed, backend = "memory", ...options }: PDConfig & { seed?: number; backend?: GameBackend } = {}) {
    const config = pdConfig(options);
    super({
      players: config.agentNames, seed, policy: prisonersDilemmaRL(),
      createMatch: next => prisonersDilemma.create(config, { seed: next, backend }),
    });
  }

  getStatistics() {
    return pdStatistics(this.current(this._possibleAgents[0]).view);
  }

  getHistory() {
    const { view } = this.current(this._possibleAgents[0]);
    const { agentNames: [a, b], history: [first, second] } = view;
    return Array.from(first, (choice, i) => {
      const { p1, p2 } = pdPayoff(view, i);
      return {
        round: i + 1, actions: { [a]: action(choice), [b]: action(second[i]) }, rewards: { [a]: p1, [b]: p2 },
      };
    });
  }

  render(): void {
    const { agentNames, history, scores, maxRounds } = this.current(this._possibleAgents[0]).view;
    const seats = agentNames.map((name, i) => `${name}: ${history[i].at(-1) ?? "–"} (${scores[i]})`);
    console.info(`Round ${history[0].length}/${maxRounds} — ${seats.join(", ")}`);
  }
}
