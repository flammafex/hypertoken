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

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { MoveLabel } from "../engine/PlayerAdapter.js";
import type { PlayerSession } from "../engine/PlayerSession.js";
import { createMcpAdapter } from "./PlayerTools.js";

/** One seat per server. Keep the SDK and transport out of the browser entry point. */
export function createPlayerMcpServer<View, Moves>(
  session: PlayerSession<View, Moves>, label?: MoveLabel<View, Moves>,
): Server {
  const adapter = createMcpAdapter(session, label);
  const server = new Server({ name: "hypertoken-player", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, adapter.listTools);
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => adapter.callTool(params.name, params.arguments));
  return server;
}
