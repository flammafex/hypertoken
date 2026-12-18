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

import type { PlayerObservation } from "hypertoken-monorepo";
import type { BlackjackAction, BlackjackMoves, BlackjackView } from "./BlackjackGame.js";
import { handTotal, points, rank } from "./BlackjackCards.js";

export type BlackjackStyle = "basic" | "conservative" | "aggressive" | "always-hit" | "table";

/** Choose an index in the public menu. Only the full-table strategy raises the stake. */
export function createBlackjackBot(style: BlackjackStyle = "basic") {
  return ({ view, legalMoves }: PlayerObservation<BlackjackView, BlackjackMoves>) => {
    const index = (type: BlackjackAction) => legalMoves.findIndex(move => move.type === type);
    const p = view.me!;
    const cards = p.hands[p.current].cards;
    const { value, soft } = handTotal(cards);
    const up = points(view.dealer[0]);
    const dealer = style === "table" && up === 1 ? 11 : up;
    if (style === "table") {
      if (index("surrender") >= 0 && !soft && ((value === 16 && dealer >= 9) || (value === 15 && dealer === 10))) {
        return index("surrender");
      }
      const pair = rank(cards[0]);
      if (index("split") >= 0 && (
        pair === "A" || pair === "8" || (pair === "9" && dealer !== 7 && dealer <= 9) ||
        (pair === "7" && dealer <= 7) || (pair === "6" && dealer <= 6) ||
        (["2", "3"].includes(pair) && dealer >= 4 && dealer <= 7)
      )) return index("split");
      const double = soft
        ? value >= 13 && value <= 18 && dealer <= 6 && dealer >= (value < 15 ? 5 : value < 17 ? 4 : 3)
        : value === 11 || (value === 10 && dealer <= 9) || (value === 9 && dealer >= 3 && dealer <= 6);
      if (double && index("double") >= 0) return index("double");
    }
    if (index("decline") >= 0) return index("decline");
    const hit = style === "always-hit" || (style === "aggressive" ? value < 19 :
      style === "conservative" ? value < 17 :
      value < 17 && (soft || value <= 11 || dealer >= 7 || (value === 12 && dealer <= 3)));
    return hit && index("hit") >= 0 ? index("hit") : index("stand");
  };
}
