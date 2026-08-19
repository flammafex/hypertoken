/**
 * CRDT Cuttle Game Actions
 *
 * CRDT-aware version of game-actions.js. Instead of storing game state on
 * engine._gameState (mutable JS object), writes sanitized snapshots to Chronicle
 * via the current action context's mutate("game:setState", ...) after each action. ConsensusCore
 * then syncs state to peers.
 *
 * On receiving remote state (via CRDT sync), loads the snapshot into the local
 * CuttleGame instance.
 *
 * Usage:
 *   import "./crdt-actions.js";  // Register CRDT-aware actions
 *   const engine = new Engine();
 *   await engine.dispatch("cuttle:init", { seed: 12345 });
 *   engine.connect("ws://localhost:9091");
 */

import { ActionRegistry } from "../../engine/actions.js";
import { CuttleGame } from "./CuttleGame.js";
import { sanitizeForSync, loadFromSync } from "./crypto.js";

/**
 * Get or create the CuttleGame instance for an engine.
 * Stored on engine._cuttleGame (same as game-actions.js).
 */
function getOrCreateGame(engine, config) {
  if (!engine._cuttleGame) {
    engine._cuttleGame = new CuttleGame(config || {});
  }
  return engine._cuttleGame;
}

/**
 * Get the game instance for an engine (or null).
 */
export function getGameInstance(engine) {
  return engine?._cuttleGame || null;
}

/**
 * Whether this engine may dispatch local gameplay actions.  Engines that do
 * not opt into encrypted Cuttle sessions retain the original behavior.
 */
export function isCuttleGameplayReady(engine) {
  return !engine?._cuttleReadinessRequired || engine._cuttleGameplayReady === true;
}

/** Set the local session-refresh gate used by the CRDT client. */
export function setCuttleGameplayReady(engine, ready) {
  engine._cuttleGameplayReady = ready === true;
}

/**
 * Write the current game state to Chronicle.
 * If encryption is enabled (engine._e2e and engine._peerIds set),
 * encrypts hands before writing so opponents can't read them.
 * This is what triggers CRDT sync to peers.
 */
async function syncToChronicle(engine, _message, context) {
  const game = engine._cuttleGame;
  if (!game) return;

  const snapshot = game.getState();

  // If encryption is set up, sanitize hands before syncing
  let stateToSync = snapshot;
  if (engine._e2e && engine._peerIds) {
    stateToSync = await sanitizeForSync(snapshot, engine._e2e, engine._peerIds);
  }

  // The game:setState handler JSON-sanitizes centrally (strips undefined),
  // so no explicit deep clone is needed here.
  await context.mutate("game:setState", {
    key: "cuttle",
    value: stateToSync,
    replace: true,
  });
}

/**
 * Load game state from Chronicle into the local CuttleGame instance.
 * Called when remote state arrives via CRDT sync.
 * If encryption is enabled, decrypts the local player's hand.
 * The host loads from Chronicle but preserves its own hand (which it has
 * in full, while the synced state only has a count for the host's hand).
 */
export async function loadCuttleStateFromChronicle(engine) {
  const cuttleState = engine.session.state?.cuttle;
  if (!cuttleState) return false;

  const game = getOrCreateGame(engine);

  // If encryption is set up and state has encrypted hands, decrypt own hand
  if (engine._e2e && engine._myPlayerIndex !== undefined && engine._hostPeerId) {
    if (engine._isHost) {
      // Host with encryption: preserve BOTH hands from local state.
      // The host has the full state (both hands). The synced state may have
      // encrypted/count-only hands. Preserving both hands prevents losing
      // hand data. (Without encryption, this branch is not reached.)
      const currentState = game.getState();
      const remoteState = JSON.parse(JSON.stringify(cuttleState));

      if (remoteState.players) {
        for (let i = 0; i < remoteState.players.length; i++) {
          if (currentState.players[i] && currentState.players[i].hand) {
            remoteState.players[i].hand = JSON.parse(JSON.stringify(currentState.players[i].hand));
            delete remoteState.players[i].handCount;
            delete remoteState.players[i].handEncrypted;
          }
        }
      }

      game.loadState(remoteState);
    } else {
      // Client: decrypt own hand, opponent's hand stays as count
      const decryptedState = await loadFromSync(
        cuttleState,
        engine._e2e,
        engine._myPlayerIndex,
        engine._hostPeerId
      );
      game.loadState(decryptedState);
    }
  } else {
    // No encryption — load state as-is (Phase 2 behavior)
    game.loadState(cuttleState);
  }

  return true;
}

/**
 * Set up the state sync listener for an engine.
 * When Chronicle receives remote state (source="sync" or "merge"),
 * load it into the local CuttleGame.
 *
 * This should be called once per engine, after creation.
 */
export function setupCuttleSync(engine) {
  if (engine._cuttleSyncSetup) return;
  engine._cuttleSyncSetup = true;

  engine.on("state:updated", async (e) => {
    const source = e?.source || e?.payload?.source;
    // Load from any non-local update (sync, merge, peerId, etc.)
    if (source !== "local" && source !== undefined) {
      await loadCuttleStateFromChronicle(engine);
    }
  });
}

/**
 * Configure encryption for an engine.
 * Must be called after key exchange is complete.
 *
 * @param engine - The engine instance
 * @param e2e - E2EEncryption instance with established sessions
 * @param config - { myPlayerIndex, hostPeerId, peerIds, isHost }
 */
export function configureEncryption(engine, e2e, config) {
  engine._e2e = e2e;
  engine._myPlayerIndex = config.myPlayerIndex;
  engine._hostPeerId = config.hostPeerId;
  engine._peerIds = config.peerIds; // Array indexed by player index
  engine._isHost = config.isHost || false;
  engine._cuttleReadinessRequired = true;
  setCuttleGameplayReady(engine, false);
}

// Register CRDT-aware Cuttle actions.
// These overwrite the ones from game-actions.js if both are loaded.
Object.assign(ActionRegistry, {
  /**
   * Initialize a new Cuttle game.
   * Creates the CuttleGame instance and writes initial state to Chronicle.
   */
  "cuttle:init": async (engine, { seed, variant } = {}, context) => {
    if (engine._cuttleReadinessRequired) setCuttleGameplayReady(engine, false);
    const previousGame = engine._cuttleGame;
    const game = getOrCreateGame(engine, { seed, variant: variant || "classic" });

    try {
      // Write initial state to Chronicle
      await syncToChronicle(engine, "cuttle:init", context);
      if (engine._isHost) setCuttleGameplayReady(engine, true);
    } catch (error) {
      // A newly created local game is provisional until its initial snapshot
      // commits. Restore the prior instance (or remove the provisional one)
      // when that pre-commit path fails.
      if (previousGame) {
        engine._cuttleGame = previousGame;
      } else if (engine._cuttleGame === game) {
        delete engine._cuttleGame;
      }
      throw error;
    }

    // Set up sync listener (idempotently)
    setupCuttleSync(engine);

    engine.emit("game:initialized", { variant: variant || "classic", numPlayers: 2 });
  },

  /**
   * Republish the existing game state without creating a new game.
   * Used after a host reconnects so encrypted hands are written with the
   * refreshed E2E session keys.
   */
  "cuttle:republish": async (engine, _payload = {}, context) => {
    if (engine._cuttleReadinessRequired) setCuttleGameplayReady(engine, false);
    if (!engine._cuttleGame) return;
    await syncToChronicle(engine, "cuttle:republish", context);
    if (engine._isHost) setCuttleGameplayReady(engine, true);
  },

  /**
   * Execute a game action.
   * Processes the action in CuttleGame, then writes the new state to Chronicle.
   * Includes expectedTurnNumber guard to reject stale actions.
   */
  "cuttle:action": async (engine, { action, playerIndex, expectedTurnNumber } = {}, context) => {
    if (!isCuttleGameplayReady(engine)) {
      throw new Error("Cuttle gameplay is waiting for the refreshed encrypted session state");
    }

    const game = engine._cuttleGame;
    if (!game) {
      throw new Error("Game not initialized");
    }

    // Stale action guard
    if (expectedTurnNumber !== undefined) {
      const currentState = game.getState();
      if (currentState.turnNumber !== expectedTurnNumber) {
        throw new Error(
          `Stale action: expected turn ${expectedTurnNumber}, but current is ${currentState.turnNumber}`
        );
      }
    }

    // Validate the action
    const validActions = game.getValidActions(playerIndex);
    if (validActions.length === 0) {
      throw new Error("No valid actions right now");
    }
    if (!validActions.includes(action)) {
      throw new Error(`Invalid action: ${action}`);
    }

    // CuttleGame mutates its local plain-JS state before the sanitized snapshot
    // is committed. Keep a rollback point so encryption, sanitization, or the
    // nested game:setState commit cannot leave local state ahead of the CRDT.
    const stateBeforeAction = game.getState();
    let result;
    try {
      // Execute the action
      result = game.action(playerIndex, action);
      if (!result.success) {
        throw new Error(result.message);
      }

      // Write new state to Chronicle (triggers CRDT sync)
      await syncToChronicle(engine, `cuttle:action:${action}`, context);
    } catch (error) {
      game.loadState(stateBeforeAction);
      throw error;
    }

    engine.emit("action:executed", {
      playerIndex,
      action,
      message: result.message,
    });

    // Check for game end after the Chronicle commit. A post-commit observer
    // failure must remain observable and must not roll back committed state.
    const state = game.getState();
    if (state.winner !== null) {
      engine.emit("game:won", { winner: state.winner });
    } else if (state.isDraw) {
      engine.emit("game:draw", {});
    }
  },

  /**
   * Reset the game.
   */
  "cuttle:reset": async (engine, { seed } = {}, context) => {
    const game = engine._cuttleGame;
    if (!game) return;

    const stateBeforeReset = game.getState();
    try {
      game.reset(seed);
      await syncToChronicle(engine, "cuttle:reset", context);
    } catch (error) {
      // A reset mutates the local rules object before encryption/sanitization
      // and game:setState complete. Restore it only for that pre-commit path;
      // post-commit failures remain observable and do not undo Chronicle.
      game.loadState(stateBeforeReset);
      throw error;
    }

    engine.emit("game:reset", {});
  },

  /**
   * Get valid actions for a player.
   * This is a read-only query — doesn't modify Chronicle.
   */
  "cuttle:validActions": (engine, { playerIndex } = {}) => {
    const game = engine._cuttleGame;
    if (!game) return [];

    // If we don't have a game state yet, try loading from Chronicle
    if (game.getState().turnNumber === 0 && !engine.session.state?.cuttle) {
      return [];
    }

    return game.getValidActions(playerIndex);
  },
});

/**
 * Helper to get player observation.
 * If the game doesn't exist yet, tries to load from Chronicle first.
 */
export function getPlayerObservation(engine, playerIndex) {
  let game = engine._cuttleGame;

  // If no game instance yet, try loading from Chronicle
  if (!game) {
    const cuttleState = engine.session.state?.cuttle;
    if (cuttleState) {
      game = getOrCreateGame(engine);
      game.loadState(cuttleState);
    } else {
      return null;
    }
  }

  return game.getObservation(playerIndex);
}
