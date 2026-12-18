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

import { createMcpAdapter, type McpAdapter, type PlayerMenu } from "hypertoken-monorepo";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { cuttle, type CuttleMatch, type CuttleMoves, type CuttleView } from "../../examples/cuttle/CuttleGame.js";
import { cuttleLabel, formatCuttle, randomTurn } from "../../examples/cuttle/CuttleMenu.js";

const missing = "No game in progress. Call cuttle_new_game first.";
type Decision = { text: string; isError: boolean };
const error = (text: string): Decision => ({ text, isError: true });

/** A single classic match. Only the human's numbered frame is rendered. */
export class CuttleMCPGame {
  private match?: CuttleMatch;
  private tools?: McpAdapter<CuttleView, CuttleMoves>;
  private menu?: PlayerMenu<CuttleView, CuttleMoves>;
  private next = Math.random;
  private revision = 0;
  private pending?: Promise<Decision>;

  private async run(operation: () => Promise<Decision>) {
    if (this.pending) return error("A decision is in progress.");
    this.pending = operation();
    try { return await this.pending; }
    catch { return error("Cuttle could not complete the decision."); }
    finally { this.pending = undefined; }
  }

  async newGame(variant = "classic", seed?: number) {
    if (variant !== "classic") return error("Only classic Cuttle is supported.");
    return this.run(async () => {
      const match = await cuttle.create({}, { seed });
      const previous = this.match;
      this.match = match;
      this.menu = undefined;
      this.tools = createMcpAdapter(match.forPlayer("player_0"), cuttleLabel);
      this.next = seed === undefined ? Math.random : mulberry32(seed + 100);
      await previous?.close();
      return this.advance();
    });
  }

  private async advance() {
    const bot = this.match!.forPlayer("player_1");
    for (;;) {
      const response = await this.tools!.callTool("game_observe");
      if (response.isError) throw new Error("Observation failed");
      const menu = response.structuredContent;
      if (menu.choices.length || menu.status.phase === "finished") {
        this.menu = menu;
        this.revision++;
        return { text: this.describe(), isError: false };
      }
      const obs = bot.observe();
      const result = await bot.play(obs.legalMoves[randomTurn(obs, this.next)]);
      if (result.status !== "accepted") throw new Error("Bot decision failed");
    }
  }

  async pickAction(index: number, menuId: number) {
    const menu = this.menu, tools = this.tools;
    if (!tools || !menu) return error(missing);
    if (menuId !== this.revision) return error("Stale menu. Call cuttle_list_actions again.");
    return this.run(async () => {
      const result = await tools.callTool("game_play", { menuId: menu.menuId, index });
      if (result.isError) return error(`Invalid choice.\n${this.listActions()}`);
      this.menu = undefined;
      return this.advance();
    });
  }

  listActions() {
    if (!this.menu) return missing;
    return [`Menu ${this.revision}`, ...this.menu.choices.map(c => `${c.index}. ${c.label}`)].join("\n");
  }

  describe() {
    return this.menu ? `${formatCuttle(this.menu.view)}\n${this.listActions()}` : missing;
  }

  async dispose() {
    if (this.pending) await this.pending.catch(() => {});
    const match = this.match;
    this.menu = this.tools = this.match = undefined;
    await match?.close();
  }
}
