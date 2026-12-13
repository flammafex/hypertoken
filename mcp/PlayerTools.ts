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

import { createHumanAdapter, type MoveLabel } from "../engine/PlayerAdapter.js";
import type { PlayerSession } from "../engine/PlayerSession.js";
import { isPlainObject } from "../engine/gameData.js";

function listTools() {
  return {
    tools: [
      {
        name: "game_observe",
        description: "Read your view, public game status, menuId and numbered choices. An empty menu means wait or game over.",
        inputSchema: { type: "object" as const, properties: {}, additionalProperties: false },
      },
      {
        name: "game_play",
        description: "Submit one choice from game_observe. Read game_observe again before making another decision.",
        inputSchema: {
          type: "object" as const,
          properties: {
            menuId: { type: "integer", minimum: 1 },
            index: { type: "integer", minimum: 0 },
          },
          required: ["menuId", "index"],
          additionalProperties: false,
        },
      },
    ],
  };
}

function reply(data: Record<string, unknown>, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
    isError,
  };
}

/** Transport-independent tool handlers for one player. No client-supplied identity or command. */
export function createMcpAdapter<View, Moves>(session: PlayerSession<View, Moves>, label?: MoveLabel<View, Moves>) {
  const adapter = createHumanAdapter(session, label);
  async function callTool(name: string, args: Record<string, unknown> = {}) {
    try {
      if (!isPlainObject(args)) return reply({ error: "Invalid arguments." }, true);
      const keys = Object.keys(args);
      if (name === "game_observe") {
        if (keys.length) return reply({ error: "game_observe takes no arguments." }, true);
        return reply({ ...adapter.observe() });
      }
      if (name !== "game_play") return reply({ error: "Unknown tool." }, true);
      const { menuId, index } = args;
      if (keys.length !== 2 || !keys.includes("menuId") || !keys.includes("index") ||
          typeof menuId !== "number" || !Number.isSafeInteger(menuId) || menuId < 1 ||
          typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) {
        return reply({ error: "Expected a menuId and a zero-based choice index." }, true);
      }
      const result = await adapter.play(menuId, index);
      return reply(result, result.status !== "accepted");
    } catch {
      // A host formatter or projection can throw with private details.
      return reply({ status: "failed" }, true);
    }
  }
  return Object.freeze({ listTools, callTool });
}
