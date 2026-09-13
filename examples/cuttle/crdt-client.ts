#!/usr/bin/env node
/**
 * Cuttle CRDT Client — retired private multiplayer implementation
 *
 * This retained implementation is not an available entry point. Direct
 * execution fails closed before creating an Engine, connecting to a relay, or
 * creating an E2E session.
 */

import readline from "readline";
import { Engine } from "../../engine/Engine.js";
import { E2EEncryption } from "../../network/E2EEncryption.js";
import { CuttleE2ESessionController } from "./e2e-session-controller.js";
import {
  getGameInstance,
  setupCuttleSync,
  configureEncryption,
  loadCuttleStateFromChronicle,
  setCuttleGameplayReady,
} from "./crdt-actions.js";

// Private two-way Cuttle CRDT multiplayer is intentionally unavailable. Keep
// the implementation below for security review, but do not allow it to
// initialize any runtime components or provide compatibility behavior.
console.error("Cuttle private multiplayer is unavailable.");
process.exit(1);

// Parse args
const args = process.argv.slice(2);
const RELAY_URL = args.find((a) => a.startsWith("ws://")) || "ws://localhost:9091";
const IS_HOST = args.includes("--host");

console.log("╔══════════════════════════════════════════════════════╗");
console.log("║    ⚔️  CUTTLE CRDT CLIENT (Serverless) ⚔️            ║");
console.log("╚══════════════════════════════════════════════════════╝\n");
console.log(`Role: ${IS_HOST ? "HOST (Player 0)" : "CLIENT (Player 1)"}`);
console.log("Peer ID: pending relay assignment");
console.log(`Relay: ${RELAY_URL}\n`);

// --- State ---
let engine: any = null;
let e2e: E2EEncryption | null = null;
let sessionController: CuttleE2ESessionController | null = null;
let myPeerId: string | null = null;
let hostPeerId: string | null = null;
let keysExchanged = false;
let gameStarted = false;
let gameplayReady = false;
let myPlayerIndex = IS_HOST ? 0 : 1;
let validActions: string[] = [];
let lastTurnNumber = -1;

const CUTTLE_STATE_READY = "cuttle:state-ready";

function setGameplayReady(ready: boolean): void {
  gameplayReady = ready;
  validActions = ready ? validActions : [];
  if (engine) setCuttleGameplayReady(engine, ready);
}

function eventPayload(event: any): any {
  return event?.payload !== undefined ? event.payload : event;
}

function sendStateReady(peerId: string): void {
  if (!engine?.network || !peerId) return;
  // This is deliberately a normal application transport frame.  It contains
  // no game state or plaintext hand data; the CRDT sync channel carries the
  // encrypted snapshot separately.
  engine.network.sendToPeer(peerId, { type: CUTTLE_STATE_READY });
}

async function handleStateReady(event: any): Promise<void> {
  if (IS_HOST || !engine || !keysExchanged) return;

  const message = eventPayload(event);
  const senderPeerId = message?.fromPeerId;
  // fromPeerId is transport metadata.  A claimed sender field is never used
  // as a substitute for the current host transport peer ID.
  if (message?.type !== CUTTLE_STATE_READY || senderPeerId !== hostPeerId) return;

  if (!(await loadCuttleStateFromChronicle(engine))) return;
  // The peer may have been replaced while the asynchronous decrypt/load was
  // in flight.  Do not enable gameplay for that stale session.
  if (!keysExchanged || senderPeerId !== hostPeerId) return;

  setGameplayReady(true);
  gameStarted = getGameInstance(engine) !== null;
  updateDisplay();
  showPrompt();
}

// --- Readline ---
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

// --- Card display helpers (from network-client.js) ---
function cardToDisplay(card: any): string {
  if (card.isJoker) return "🃏";
  const suitSymbols: Record<string, string> = {
    clubs: "♣", diamonds: "♦", hearts: "♥", spades: "♠",
  };
  return `${card.rank}${suitSymbols[card.suit] || "?"}`;
}

function getPoints(game: any, playerIndex: number): number {
  let points = 0;
  for (const player of game.players) {
    for (const pc of player.pointCards) {
      if (pc.controller === playerIndex) {
        const rank = pc.card.rank;
        if (rank === "A") points += 1;
        else if (["J", "Q", "K"].includes(rank)) points += 0;
        else points += parseInt(rank);
      }
    }
  }
  return points;
}

function getPointGoal(game: any, playerIndex: number): number {
  const kingCount = game.players[playerIndex].permanents.filter(
    (p: any) => p.type === "king"
  ).length;
  const goals = [21, 14, 10, 7, 5];
  return goals[Math.min(kingCount, goals.length - 1)];
}

// --- Rendering ---
function updateDisplay(): void {
  const game = getGameInstance(engine);
  if (!game) {
    console.log("Waiting for game state...\n");
    return;
  }

  const state = game.getState();

  console.clear();
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║    ⚔️  CUTTLE CRDT (Serverless + Encrypted) ⚔️       ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  console.log(`You are: Player ${myPlayerIndex}${myPlayerIndex === 1 ? " (goes first)" : " (host/dealer)"}`);
  console.log(`Encryption: ${keysExchanged ? "✅ Active" : "⏳ Pending"}`);
  console.log(`Sync: ${engine?.network ? "✅ Connected" : "❌ Disconnected"}`);

  if (!gameStarted && state.turnNumber === 0) {
    console.log("\n⏳ Waiting for game to start...\n");
    return;
  }

  gameStarted = true;

  console.log("─".repeat(55));
  console.log(`Turn: ${state.turnNumber} | Phase: ${state.phase}`);
  console.log(`Deck: ${state.deck.length} cards | Scrap: ${state.scrap.length} cards`);
  console.log("─".repeat(55));

  // Show opponent
  for (let i = 0; i < state.players.length; i++) {
    if (i === myPlayerIndex) continue;

    const player = state.players[i];
    const isCurrentTurn = state.currentPlayer === i;
    const turnMarker = isCurrentTurn ? " ← TURN" : "";

    console.log(`\n👤 OPPONENT (Player ${i})${turnMarker}:`);
    console.log(`   Points: ${getPoints(state, i)}/${getPointGoal(state, i)}`);

    // Opponent hand — only show count (encrypted)
    const handCount = player.handCount ?? player.hand.length;
    console.log(`   Hand: ${handCount} cards (hidden)`);

    const pointDisplay = player.pointCards
      .filter((pc: any) => pc.controller === i)
      .map((pc: any) => {
        const jacks = pc.attachedJacks?.length > 0 ? `(J×${pc.attachedJacks.length})` : "";
        return cardToDisplay(pc.card) + jacks;
      })
      .join(" ");
    console.log(`   Point Cards: ${pointDisplay || "(none)"}`);

    const permDisplay = player.permanents.map((p: any) => cardToDisplay(p.card)).join(" ");
    console.log(`   Permanents: ${permDisplay || "(none)"}`);
  }

  // Your info
  const myPlayer = state.players[myPlayerIndex];
  const isMyTurn = state.currentPlayer === myPlayerIndex;
  const turnMarker = isMyTurn ? " ← YOUR TURN" : "";

  console.log(`\n🎮 YOU (Player ${myPlayerIndex})${turnMarker}:`);
  console.log(`   Points: ${getPoints(state, myPlayerIndex)}/${getPointGoal(state, myPlayerIndex)}`);

  // Your hand — show actual cards (decrypted)
  if (myPlayer.hand.length > 0) {
    console.log(`   Hand: ${myPlayer.hand.map(cardToDisplay).join(" ")}`);
  } else if (myPlayer.handCount) {
    console.log(`   Hand: ${myPlayer.handCount} cards (decrypting...)`);
  } else {
    console.log(`   Hand: (empty)`);
  }

  const myPointDisplay = myPlayer.pointCards
    .filter((pc: any) => pc.controller === myPlayerIndex)
    .map((pc: any) => {
      const jacks = pc.attachedJacks?.length > 0 ? `(J×${pc.attachedJacks.length})` : "";
      return cardToDisplay(pc.card) + jacks;
    })
    .join(" ");
  console.log(`   Point Cards: ${myPointDisplay || "(none)"}`);

  const myPermDisplay = myPlayer.permanents.map((p: any) => cardToDisplay(p.card)).join(" ");
  console.log(`   Permanents: ${myPermDisplay || "(none)"}`);

  if (state.lastAction) {
    console.log(`\n📢 Last: ${state.lastAction}`);
  }

  console.log("─".repeat(55));

  // Game over
  if (state.winner !== null) {
    if (state.winner === myPlayerIndex) {
      console.log("\n🎉 YOU WIN! 🎉");
    } else {
      console.log(`\n😔 Player ${state.winner} wins. Better luck next time!`);
    }
  } else if (state.isDraw) {
    console.log("\n🤝 It's a draw!");
  }

  // Update valid actions
  validActions = game.getValidActions(myPlayerIndex);
  lastTurnNumber = state.turnNumber;
}

// --- Action formatting (from network-client.js) ---
function formatAction(action: string): string {
  const game = getGameInstance(engine);
  if (!game) return action;

  const state = game.getState();
  const myPlayer = state.players[myPlayerIndex];
  const parts = action.split(":");

  const findCard = (id: string): string => {
    const cardId = parseInt(id);
    for (const c of myPlayer.hand) {
      if (c.id === cardId) return cardToDisplay(c);
    }
    for (const p of state.players) {
      for (const pc of p.pointCards) {
        if (pc.card.id === cardId) return cardToDisplay(pc.card);
        for (const j of pc.attachedJacks || []) {
          if (j.id === cardId) return cardToDisplay(j);
        }
      }
      for (const perm of p.permanents) {
        if (perm.card.id === cardId) return cardToDisplay(perm.card);
      }
    }
    for (const c of state.scrap) {
      if (c.id === cardId) return cardToDisplay(c);
    }
    return `#${id}`;
  };

  switch (parts[0]) {
    case "draw": return "Draw a card";
    case "pass": return "Pass";
    case "point": return `Play ${findCard(parts[1])} for points`;
    case "oneoff":
      if (parts[2] === "target") return `Play ${findCard(parts[1])} one-off → Player ${parts[3]}`;
      if (parts.length > 3) return `Play ${findCard(parts[1])} one-off → ${findCard(parts[3])}`;
      return `Play ${findCard(parts[1])} one-off`;
    case "permanent":
      if (parts.length > 2) return `Play ${findCard(parts[1])} (Jack) on ${findCard(parts[2])}`;
      return `Play ${findCard(parts[1])} permanent`;
    case "scuttle": return `Scuttle ${findCard(parts[2])} with ${findCard(parts[1])}`;
    case "counter": return `Counter with ${findCard(parts[1])}`;
    case "choose": return `Retrieve ${findCard(parts[1])} from scrap`;
    case "discard": return `Discard ${findCard(parts[1])}`;
    case "five_discard": return `Discard ${findCard(parts[1])} (then draw 3)`;
    case "scrap_seven":
      if (parts.length > 1) return `Scrap ${findCard(parts[1])} (can't play it)`;
      return "Scrap the drawn card (can't play it)";
    case "joker": return `Use 🃏 Joker to steal ${findCard(parts[2])}`;
    default:
      if (parts[0].startsWith("seven_")) {
        const subType = parts[0].replace("seven_", "");
        return `(7) ${formatAction(subType + ":" + parts.slice(1).join(":"))}`;
      }
      return action;
  }
}

// --- Input handling ---
function showPrompt(): void {
  if (!gameplayReady) return;

  if (!gameStarted) {
    rl.question("Waiting for game... (Ctrl+C to quit): ", handleInput);
    return;
  }

  const game = getGameInstance(engine);
  if (!game) {
    rl.question("Waiting for state... (Ctrl+C to quit): ", handleInput);
    return;
  }

  const state = game.getState();

  if (state.winner !== null || state.isDraw) {
    rl.question('Game over! Type "quit": ', handleInput);
    return;
  }

  if (validActions.length > 0) {
    console.log("\n📋 Your actions:");
    validActions.forEach((action, i) => {
      console.log(`   ${i + 1}. ${formatAction(action)}`);
    });
    rl.question("\nChoose action (number) or 'help': ", handleInput);
  } else {
    rl.question("Waiting for your turn... (type 'help'): ", handleInput);
  }
}

async function handleInput(input: string): Promise<void> {
  if (!gameplayReady) return;

  const cmd = input.trim().toLowerCase();

  if (cmd === "help") {
    console.log("\nCommands:");
    console.log("  1-N     - Make a move (enter the action number)");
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
    engine?.disconnect();
    process.exit(0);
    return;
  }

  // Try to parse as action number
  const choice = parseInt(cmd) - 1;

  if (!isNaN(choice) && choice >= 0 && choice < validActions.length) {
    const action = validActions[choice];
    console.log(`\n📤 Sending action: ${formatAction(action)}`);

    try {
      await engine.dispatch("cuttle:action", {
        action,
        playerIndex: myPlayerIndex,
        expectedTurnNumber: lastTurnNumber,
      });
      // State update will trigger re-render via the state:updated listener
    } catch (err: any) {
      console.error(`\n❌ Action failed: ${err.message}\n`);
    }
    // Don't call showPrompt here — the state:updated event will trigger updateDisplay + showPrompt
  } else if (validActions.length > 0) {
    console.log("Invalid choice. Enter a number from the list.");
    showPrompt();
  } else {
    showPrompt();
  }
}

function showRules(): void {
  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║                        CUTTLE RULES                              ║
╠══════════════════════════════════════════════════════════════════╣
║ OBJECTIVE: Be first to accumulate 21+ points in point cards.     ║
║                                                                  ║
║ POINT CARDS (A-10): Play for points equal to rank (A=1)          ║
║                                                                  ║
║ ONE-OFF EFFECTS:                                                 ║
║   A  - Destroy ALL point cards                                   ║
║   2  - Destroy a permanent OR counter another one-off            ║
║   3  - Retrieve any card from the scrap pile                     ║
║   4  - Opponent discards 2 cards from hand                       ║
║   5  - Draw 2 cards                                              ║
║   6  - Destroy ALL permanents                                    ║
║   7  - Draw a card and MUST play it immediately                  ║
║   9  - Return a PERMANENT to its owner's hand                    ║
║                                                                  ║
║ PERMANENTS:                                                      ║
║   8  - "Glasses" - Opponent's hand is revealed to you            ║
║   J  - Steal control of a point card                             ║
║   Q  - Protect your other cards from being targeted              ║
║   K  - Reduce your goal: 21 → 14 → 10 → 7 → 5                    ║
║                                                                  ║
║ SCUTTLING: Use a higher card to destroy opponent's point card.   ║
║   Suits break ties: ♣ < ♦ < ♥ < ♠                                ║
╚══════════════════════════════════════════════════════════════════╝
`);
}

// --- Main setup ---
async function main(): Promise<void> {
  console.log("How to play:");
  console.log("  • Enter action number to play");
  console.log('  • Type "help" for commands');
  console.log('  • Type "rules" for game rules');
  console.log('  • Type "quit" to exit\n');

  // Create engine with TS-only path (required for CRDT sync)
  engine = new Engine();

  // Set up sync listener
  setupCuttleSync(engine);

  // Set up encryption
  e2e = new E2EEncryption();
  sessionController = new CuttleE2ESessionController(e2e);

  sessionController.on("e2e:session-established", async (event: any) => {
    const peerId = event?.payload?.peerId;
    if (!myPeerId || typeof peerId !== "string" || keysExchanged) return;

    hostPeerId = IS_HOST ? myPeerId : peerId;
    const peerIds = IS_HOST ? [myPeerId, peerId] : [peerId, myPeerId];
    keysExchanged = true;

    configureEncryption(engine, e2e, {
      myPlayerIndex,
      hostPeerId,
      peerIds,
      isHost: IS_HOST,
    });

    console.log(`✅ Encryption established with ${peerId}`);
    console.log(`🔐 Encryption configured. ${IS_HOST ? "Host" : "Client"} ready.`);

    // Reconnects refresh encryption sessions but must not initialize a second
    // CRDT game on a host that already has one.
    const existingGame = getGameInstance(engine);
    if (IS_HOST && existingGame) {
      await engine.dispatch("cuttle:republish");
      setGameplayReady(true);
      sendStateReady(peerId);
    } else if (IS_HOST && !gameStarted) {
      console.log("\n🎮 Initializing game...");
      await engine.dispatch("cuttle:init", { seed: Math.floor(Math.random() * 1000000), variant: "classic" });
      gameStarted = true;
      setGameplayReady(true);
      sendStateReady(peerId);
      updateDisplay();
      showPrompt();
    }
  });

  // Listen for state updates to re-render
  engine.on("state:updated", () => {
    if (gameStarted || getGameInstance(engine)) {
      gameStarted = true;
      updateDisplay();
      showPrompt();
    }
  });

  engine.on("net:peer:disconnected", () => {
    keysExchanged = false;
    hostPeerId = null;
    setGameplayReady(false);
  });

  engine.on("net:disconnected", () => {
    // Relay reconnects assign a fresh local ID. Clear all old identity-derived
    // state so the controller can initialize and resend keys for the new ID.
    myPeerId = null;
    hostPeerId = null;
    keysExchanged = false;
    setGameplayReady(false);
  });

  // Connect to relay
  console.log(`Connecting to ${RELAY_URL}...`);
  engine.on("net:ready", (event: any) => {
    const peerId = event?.payload?.peerId || event?.peerId;
    if (!sessionController || typeof peerId !== "string") return;
    myPeerId = peerId;
    console.log(`Peer ID: ${myPeerId}`);
    void sessionController.initialize(peerId).catch((err) => {
      console.error("Failed to initialize encryption:", err);
    });
  });
  engine.connect(RELAY_URL);
  const network = engine.network;
  if (!network || !sessionController) throw new Error("Network was not created");
  network.on("net:message", handleStateReady);
  sessionController.attach(network);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

// Handle Ctrl+C
process.on("SIGINT", () => {
  console.log("\n\nGoodbye! 👋\n");
  engine?.disconnect();
  process.exit(0);
});
