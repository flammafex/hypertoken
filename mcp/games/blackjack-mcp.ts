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

import { createMcpAdapter, type McpAdapter } from "hypertoken-monorepo";
import { blackjack, type BlackjackMatch, type BlackjackMoves, type BlackjackView } from "../../examples/blackjack/BlackjackGame.js";
import { formatBlackjack, type BlackjackMenu } from "../../examples/blackjack/BlackjackMenu.js";

/** Only seat menus reach the stdio tools or the game resource. */
export class BlackjackMCPGame {
  private match?: BlackjackMatch;
  private tools?: McpAdapter<BlackjackView, BlackjackMoves>;
  private menu?: BlackjackMenu;
  private generation = 0;
  private pending = false;

  async deal(seed?: number): Promise<string> {
    const closing = this.dispose();
    const generation = this.generation;
    await closing;
    const match = await blackjack.create({ allowLateSurrender: true }, { seed });
    if (generation !== this.generation) {
      await match.close();
      return "Game replaced.";
    }
    this.match = match;
    this.tools = createMcpAdapter(match.forPlayer("Player"));
    return this.refresh();
  }

  private async refresh() {
    const tools = this.tools!;
    const result = await tools.callTool("game_observe");
    if (tools !== this.tools || result.isError) return "Unable to read this game.";
    this.menu = result.structuredContent;
    return this.describe();
  }

  describe(): string {
    return this.menu ? formatBlackjack(this.menu) : "No game in progress. Call blackjack_new_game first.";
  }

  async play(action: string): Promise<string> {
    if (!this.menu || !this.tools) return this.describe();
    const choice = this.menu.choices.find(c => c.move.type === action);
    if (!choice || this.pending) return `Action unavailable.\n${this.describe()}`;
    const tools = this.tools;
    this.pending = true;
    try {
      const result = await tools.callTool("game_play", { menuId: this.menu.menuId, index: choice.index });
      if (tools !== this.tools || result.isError) return "Action unavailable.";
      return await this.refresh();
    } finally {
      this.pending = false;
    }
  }

  async dispose() {
    this.generation++;
    const match = this.match;
    this.match = this.tools = this.menu = undefined;
    if (match) {
      await match.whenIdle();
      await match.close();
    }
  }
}
