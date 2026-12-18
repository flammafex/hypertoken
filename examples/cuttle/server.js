#!/usr/bin/env node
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
import { CuttleRoomServer } from "./CuttleRoomServer.js";

let port = 8080;
for (const arg of process.argv.slice(2)) {
  if (!arg.startsWith("--") && !isNaN(parseInt(arg))) port = parseInt(arg);
}

console.log("╔══════════════════════════════════════════════════════╗");
console.log("║      ⚔️  CUTTLE MULTIPLAYER SERVER (ROOMS) ⚔️         ║");
console.log("╚══════════════════════════════════════════════════════╝\n");

const server = new CuttleRoomServer({ port, verbose: true, maxRooms: 100 });
server.on("room:created", (evt) => {
  const { roomCode, clientId } = evt.payload;
  console.log(`\n📦 Room ${roomCode} created by ${clientId.substring(0, 12)}...`);
});
server.on("room:joined", (evt) => {
  const { roomCode, clientId } = evt.payload;
  console.log(`📥 Client ${clientId.substring(0, 12)}... joined room ${roomCode}`);
});
server.on("room:left", (evt) => {
  const { roomCode, clientId } = evt.payload;
  console.log(`📤 Client ${clientId.substring(0, 12)}... left room ${roomCode}`);
});
server.on("room:deleted", (evt) => {
  const { roomCode } = evt.payload;
  console.log(`🗑️  Room ${roomCode} deleted (empty)`);
});

await server.start();
const address = server.wss.address();
if (typeof address === "object" && address) port = address.port;

console.log("\nServer ready! Players can connect to:");
console.log(`  ws://localhost:${port}`);
console.log(`  ws://<your-ip>:${port}  (for LAN play)\n`);
console.log("Room Commands:");
console.log('  { cmd: "room:create", variant: "classic" }');
console.log('  { cmd: "room:join", roomCode: "ABCD-1234" }');
console.log('  { cmd: "room:list" }\n');
console.log("Press Ctrl+C to stop the server.\n");

process.on("SIGINT", async () => {
  console.log("\n\nShutting down server...");
  await server.stop();
  process.exit(0);
});
