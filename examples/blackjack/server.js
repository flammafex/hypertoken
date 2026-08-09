/*
 * examples/blackjack/server.js
 * Fixed: Debounced round management
 */
import { Engine } from '../../engine/Engine.js';
import { UniversalRelayServer } from '../../network/UniversalRelayServer.js';
import { MultiagentBlackjackGame } from './multiagent-game.js';

async function main() {
  console.log("╔══════════════════════════════════════════╗");
  console.log("║  HYPERTOKEN BLACKJACK SERVER (HOST)      ║");
  console.log("╚══════════════════════════════════════════╝");

  // Start relay server for P2P sync
  const server = new UniversalRelayServer({ port: 9090, verbose: false });
  await server.start();

  // Host engine connects as a peer
  const engine = new Engine();
  engine.connect("ws://localhost:9090");

  const game = new MultiagentBlackjackGame(engine, {
    isHost: true,
    numAgents: 2,
    agentNames: ["Alice", "Bob"],
    initialBankroll: 1000
  });

  // Agent resources (bankroll, currentBet, etc.) are synced to the CRDT
  // document via MultiagentBlackjackGame.syncToChronicle() — no polling shim
  // required. Peers receive updates through the normal state:updated event.

  console.log("\n⏳ Waiting for 2 agents to connect...");

  const checkConnections = setInterval(() => {
    if (server.clientCount >= 3) {
        clearInterval(checkConnections);
        startGameSequence(engine, game);
    } else {
        const joined = Math.max(0, server.clientCount - 1);
        process.stdout.write(`\r   Agents joined: ${joined}/2`);
    }
  }, 1000);
}

// Flag to prevent overlapping round logic
let roundTransitioning = false;

function startGameSequence(engine, game) {
    console.log("\n\n✅ All agents connected! Starting in 3 seconds...");

    setTimeout(async () => {
        await game._ready;
        console.log("🎲 Placing initial bets (Auto-Ante $10)...");
        await Promise.all([game.setBet("Alice", 10), game.setBet("Bob", 10)]);

        setTimeout(async () => {
            console.log("🚀 Initial Deal...");
            await game.deal();
        }, 1000);

    }, 3000);

    engine.loop.on("loop:stop", async (e) => {
        // GUARD: If we are already transitioning, ignore this event
        if (roundTransitioning) return;

        const phase = e.payload.phase || engine.loop.phase;
        
        if (phase === "dealer" || e.payload.reason === "no_agents") {
            roundTransitioning = true; // LOCK
            
            console.log("\n🛑 All agents finished. Dealer's turn.");
            await game.playDealer();
            
            console.log("⏳ Next round in 10 seconds...");
            
            setTimeout(async () => {
                console.log("\n🎰 NEW ROUND - Place your bets!");
                
                await Promise.all([game.setBet("Alice", 0), game.setBet("Bob", 0)]);
                
                setTimeout(async () => {
                    let autoBet = false;
                    for (const name of ["Alice", "Bob"]) {
                        const agent = game.getAgent(name);
                        if (agent?.resources.currentBet === 0 && agent.resources.bankroll >= 10) {
                            await game.setBet(name, 10);
                            autoBet = true;
                        }
                    }
                    if (autoBet) console.log("🎲 Auto-bets placed for slow agents.");
                    
                    console.log("🚀 Dealing...");
                    await game.deal();
                    
                    roundTransitioning = false; // UNLOCK
                }, 5000);
            }, 5000);
        }
    });
}

main();
