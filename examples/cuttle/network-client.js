#!/usr/bin/env node
/**
 * Cuttle Multiplayer Client
 *
 * Interactive command-line client for playing network Cuttle.
 *
 * Usage:
 *   node --loader ../../test/ts-esm-loader.js network-client.js [server-url] [room-code]
 *
 * Examples:
 *   node --loader ../../test/ts-esm-loader.js network-client.js
 *   node --loader ../../test/ts-esm-loader.js network-client.js ws://192.168.1.5:8080
 */

import WebSocket from "ws";
import readline from "readline";
import { formatCuttle } from "./CuttleMenu.js";

const SERVER_URL = process.argv[2] || "ws://localhost:8080";
const JOIN_CODE = process.argv[3];

console.log("╔══════════════════════════════════════════════════════╗");
console.log("║         ⚔️  CUTTLE MULTIPLAYER CLIENT ⚔️              ║");
console.log("╚══════════════════════════════════════════════════════╝\n");

// State
let socket = null;
let gameState = null;
let validActions = [];
let myPlayerIndex = null;
let roomCode = null;
let connected = false;
let menuId;
let labels = [];

// Create readline interface
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});
// Room updates can replace the prompt before the player answers it.
rl.on("line", handleInput);

function connect() {
  console.log(`Connecting to ${SERVER_URL}...`);

  socket = new WebSocket(SERVER_URL);

  socket.on("open", () => {
    connected = true;
    console.log("✓ Connected to server!\n");

    send(JOIN_CODE && JOIN_CODE !== "--variant"
      ? { cmd: "room:join", roomCode: JOIN_CODE }
      : { cmd: "room:create", variant: process.argv[4] || "classic" });
  });

  socket.on("message", (data) => {
    handleMessage(JSON.parse(data.toString()));
  });

  socket.on("close", () => {
    connected = false;
    console.log("\n❌ Disconnected from server");
    process.exit(0);
  });

  socket.on("error", (err) => {
    console.error("Connection error:", err.message);
    process.exit(1);
  });
}

function send(msg) {
  if (socket && connected) {
    socket.send(JSON.stringify(msg));
  }
}

function handleMessage(msg) {
  if (msg.cmd === "room:created" || msg.cmd === "room:joined") {
    roomCode = msg.roomCode;
  } else if (msg.cmd !== "state" || msg.roomCode !== roomCode) {
    if (msg.cmd === "error" || msg.cmd === "room:error") {
      console.log(`\n❌ Error: ${msg.message}\n`);
      if (msg.cmd === "room:error") socket.close();
      else showPrompt();
    }
    return;
  }
  if (msg.state?._gameState) {
    gameState = msg.state._gameState;
    myPlayerIndex = msg.state.playerIndex >= 0 ? msg.state.playerIndex : null;
    validActions = msg.state.validActions?.[myPlayerIndex] ?? [];
    if (menuId !== msg.state.menuId && rl.line) {
      // A partially typed number belongs to the previous menu.
      rl.line = "";
      rl.cursor = 0;
    }
    menuId = msg.state.menuId;
    labels = msg.state.labels;
    updateDisplay();
    showPrompt();
  }
}

function canVote() {
  return myPlayerIndex !== null && gameState?.gameStarted && gameState.game.phase === "complete" &&
    !gameState.readyForNextGame[myPlayerIndex];
}

function updateDisplay() {
  console.clear();
  console.info(`Room: ${roomCode} · ${myPlayerIndex === null ? "Spectating" : `Player ${myPlayerIndex}`}`);
  console.info(formatCuttle(gameState.game));
  if (!gameState.gameStarted) console.info("Waiting for players…");
}

function showPrompt() {
  if (!connected) return;

  if (!gameState?.gameStarted) {
    rl.setPrompt("Waiting for players... (Ctrl+C to quit): ");
  } else if (myPlayerIndex === null) {
    rl.setPrompt("Watching (type 'quit' to leave): ");
  } else if (gameState.game.phase === "complete") {
    rl.setPrompt(canVote() ? 'Game over! Type "reset" or "quit": ' : "Waiting for rematch votes (type 'quit' to leave): ");
  } else if (validActions.length) {
    console.info("\n📋 Your actions:");
    labels.forEach((label, i) => console.info(`   ${i + 1}. ${label}`));
    rl.setPrompt("\nChoose action (number) or 'help': ");
  } else {
    rl.setPrompt("Waiting for your turn... (type 'help'): ");
  }
  rl.prompt(true);
}

function handleInput(input) {
  const cmd = input.trim().toLowerCase();

  if (cmd === "help") {
    console.log("\nCommands:");
    console.log("  1-N     - Make a move (enter the action number)");
    if (canVote()) console.info("  reset   - Ready for a rematch");
    console.log("  rules   - Show game rules");
    console.log("  quit    - Exit the game");
    console.log("");
    showPrompt();
    return;
  }

  if (cmd === "rules") {
    showRules();
    showPrompt();
    return;
  }

  if (cmd === "quit" || cmd === "exit") {
    console.log("\nGoodbye! 👋\n");
    socket.close();
    process.exit(0);
    return;
  }

  if (cmd === "reset" && canVote()) {
    send({ cmd: "dispatch", type: "cuttle:ready", payload: { menuId } });
    return;
  }

  const action = validActions[Number(cmd) - 1];
  if (action) {
    send({ cmd: "dispatch", type: "cuttle:action", payload: { action, menuId } });
  } else {
    if (validActions.length) console.info("Invalid choice. Enter a number from the list.");
    showPrompt();
  }
}

function showRules() {
  console.info("Reach your point goal with A–10. Scuttle points with a higher card. Kings lower your goal.");
  console.info("Eights show hands, Jacks transfer points, Queens protect cards and Twos counter one-offs.");
  console.info("See examples/cuttle/README.md for variant rules.");
}

// Start
console.log("How to play:");
console.log("  • Enter action number to play");
console.log('  • Type "help" for commands');
console.log('  • Type "rules" for game rules');
console.log('  • Type "quit" to exit\n');

connect();

// Handle Ctrl+C
process.on("SIGINT", () => {
  console.log("\n\nGoodbye! 👋\n");
  if (socket) socket.close();
  process.exit(0);
});
