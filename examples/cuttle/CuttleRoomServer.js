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
import { Engine } from "../../engine/Engine.js";
import { RoomAuthoritativeServer } from "../../network/RoomAuthoritativeServer.js";
import { getGameInstance } from "./game-actions.js";

const SEAT_COUNTS = new Map([["classic", 2], ["standard", 2], ["cutthroat", 3], ["team", 4]]);
const PLAYER_ACTIONS = new Set(["cuttle:action", "cuttle:ready", "cuttle:validActions"]);

function optionalString(value, maxLength) {
  return value === undefined || (typeof value === "string" && value.length <= maxLength);
}

/**
 * Setup engine event listeners for logging
 */
function setupEngineListeners(engine, roomCode) {
  const prefix = `[${roomCode}]`;

  engine.on("player:registered", (evt) => {
    const { playerIndex, clientId } = evt.payload || evt;
    console.log(`${prefix} ✓ Player ${playerIndex} registered (${clientId.substring(0, 12)}...)`);
  });

  engine.on("game:started", (evt) => {
    const { numPlayers } = evt.payload || evt;
    console.log(`${prefix} 🎮 Game started! ${numPlayers} players connected.`);
  });

  engine.on("spectator:joined", (evt) => {
    const { clientId } = evt.payload || evt;
    console.log(`${prefix} 👁️  Spectator joined (${clientId.substring(0, 12)}...)`);
  });

  engine.on("action:executed", (evt) => {
    // Log only the public message so the operator console never shows hidden cards.
    const { playerIndex, publicMessage } = evt.payload || evt;
    console.log(`${prefix} → Player ${playerIndex}: ${publicMessage ?? "acts"}`);
  });

  engine.on("game:won", (evt) => {
    const { winner } = evt.payload || evt;
    console.log(`${prefix} 🏆 Game Over! Player ${winner} wins!`);
  });

  engine.on("game:draw", () => {
    console.log(`${prefix} 🤝 Game Over! It's a draw!`);
  });

  engine.on("player:ready", (evt) => {
    const { playerIndex } = evt.payload || evt;
    console.log(`${prefix} ✓ Player ${playerIndex} is ready for next game`);
  });

  engine.on("game:reset", () => {
    console.log(`${prefix} 🔄 Game reset. Ready for new game.`);
  });

  engine.on("player:left", (evt) => {
    const { playerIndex, clientId } = evt.payload || evt;
    console.log(`${prefix} ✗ Player ${playerIndex} left (${clientId.substring(0, 12)}...)`);
  });

  engine.on("player:disconnected", (evt) => {
    const { playerIndex, clientId } = evt.payload || evt;
    console.log(`${prefix} ⚠️  Player ${playerIndex} disconnected (${clientId.substring(0, 12)}...)`);
  });

  engine.on("player:reconnected", (evt) => {
    const { playerIndex, clientId } = evt.payload || evt;
    console.log(`${prefix} 🔄 Player ${playerIndex} reconnected (${clientId.substring(0, 12)}...)`);
  });
}

/**
 * CuttleRoomServer - Extends RoomAuthoritativeServer for Cuttle-specific logic
 */
export class CuttleRoomServer extends RoomAuthoritativeServer {
  /** @param {import("../../network/RoomAuthoritativeServer.js").RoomAuthoritativeServerOptions & {seed?: number}} [options] */
  constructor(options = {}) {
    super(options);

    // A connection is bound only after registration succeeds. Never use a
    // wire-supplied ID to look up an existing player.
    this.connectionToPlayer = new Map();
    this.roomOperations = Promise.resolve();

    this.createRoomEngine = (roomCode) => {
      const engine = new Engine();
      if (this.verbose) setupEngineListeners(engine, roomCode);
      return engine;
    };

    this.initializeRoom = async (engine, roomCode, variant) => {
      await engine.dispatch("cuttle:init", { variant: variant || "classic", seed: options.seed });
      if (this.verbose) console.log(`[${roomCode}] Room created (${variant || "classic"} variant)`);
    };
  }

  getPlayerIndex(connectionId, roomCode, state) {
    if (this.clientRooms.get(connectionId) !== roomCode || !this.clients.has(connectionId)) return -1;
    const playerId = this.connectionToPlayer.get(connectionId);
    if (!playerId || !state) return -1;
    for (let i = 0; i < state.numPlayers; i++) {
      if (state.players[i] === playerId && !state.disconnectedSlots.includes(i)) return i;
    }
    return -1;
  }

  getStateForRoom(roomCode, connectionId) {
    const engine = this.rooms.get(roomCode)?.engine;
    const gameInstance = getGameInstance(engine);
    if (!gameInstance || !engine._gameState) return null;

    const state = JSON.parse(JSON.stringify(engine._gameState));
    const game = state.game;
    const playerIndex = this.getPlayerIndex(connectionId, roomCode, state);
    const observation = playerIndex >= 0 ? gameInstance.getObservation(playerIndex) : null;
    const visibleHands = new Set([playerIndex]);
    for (const opponent of observation?.opponents ?? []) {
      if (opponent.hand !== null) visibleHands.add(opponent.playerIndex);
    }

    // Do not forward raw action commands or private rule-engine messages.
    const history = state.history.map(({ playerIndex, publicMessage, timestamp }) => ({
      playerIndex,
      message: publicMessage ?? `Player ${playerIndex} acts`,
      timestamp,
    }));
    const ownHand = game.players[playerIndex]?.hand ?? [];
    const pendingOneOff = game.pendingOneOff;
    const pendingRoyal = game.pendingRoyal;
    return {
      roomCode,
      playerIndex,
      validActions: observation && state.gameStarted ? { [playerIndex]: gameInstance.getValidActions(playerIndex) } : {},
      _gameState: {
        variant: state.variant,
        numPlayers: state.numPlayers,
        players: Object.fromEntries(Object.entries(state.players).map(([seat, id]) => [seat, id !== null])),
        spectatorCount: state.spectators.length,
        disconnectedSlots: state.disconnectedSlots,
        gameStarted: state.gameStarted,
        readyForNextGame: state.readyForNextGame,
        history,
        game: {
          players: game.players.map(({ hand, pointCards, permanents }, index) => ({
            hand: visibleHands.has(index) ? hand : Array(hand.length).fill(null),
            pointCards,
            permanents,
          })),
          deck: Array(game.deck.length).fill(null),
          scrap: game.scrap,
          currentPlayer: game.currentPlayer,
          phase: game.phase,
          pendingOneOff: pendingOneOff ? {
            card: pendingOneOff.card,
            player: pendingOneOff.player,
            target: pendingOneOff.target,
            targetPlayer: pendingOneOff.targetPlayer,
            counterChain: pendingOneOff.counterChain,
          } : null,
          pendingRoyal: pendingRoyal ? {
            card: pendingRoyal.card,
            player: pendingRoyal.player,
            type: pendingRoyal.type,
            targetCardId: pendingRoyal.targetCardId,
            destinationPlayer: pendingRoyal.destinationPlayer,
            respondersRemaining: pendingRoyal.respondersRemaining.filter((seat) => seat === playerIndex),
          } : null,
          sevenDrawnCard: observation?.sevenDrawnCard ? game.sevenDrawnCard : null,
          sevenRevealedCards: observation?.sevenRevealedCards ? game.sevenRevealedCards : null,
          fiveDiscardPending: game.fiveDiscardPending,
          frozenCardIds: game.frozenCardIds.filter((id) => ownHand.some((card) => card.id === id)),
          discardCount: game.discardCount,
          discardingPlayer: game.discardingPlayer,
          skipTurnPlayers: game.skipTurnPlayers,
          glassesPeekTargets: game.glassesPeekTargets.map((_, i) =>
            i === playerIndex ? observation?.glassesTargetPlayer ?? -1 : -1),
          consecutivePasses: game.consecutivePasses,
          winner: game.winner,
          isDraw: game.isDraw,
          lastAction: history.at(-1)?.message ?? null,
          turnNumber: game.turnNumber,
        },
      },
    };
  }

  beforeDispatch(connectionId, type, payload) {
    if (!PLAYER_ACTIONS.has(type) || !payload || typeof payload !== "object" || Array.isArray(payload)) return false;
    const roomCode = this.clientRooms.get(connectionId);
    const state = this.rooms.get(roomCode)?.engine._gameState;
    if (this.getPlayerIndex(connectionId, roomCode, state) < 0) return false;
    const clientId = this.connectionToPlayer.get(connectionId);
    if (payload.clientId !== undefined && payload.clientId !== clientId) return false;
    if (type === "cuttle:action" && typeof payload.action !== "string") return false;
    if (type === "cuttle:ready" &&
        (!state.gameStarted || state.disconnectedSlots.length > 0 || state.game.phase !== "complete")) return false;
    payload.clientId = clientId;
    return true;
  }

  // Membership changes are serialized, including socket closes and room switches.
  enqueueRoomOperation(operation) {
    const next = this.roomOperations.then(operation);
    this.roomOperations = next.catch(() => {});
    return next;
  }

  async leaveCuttleRoom(connectionId) {
    const room = this.getClientRoom(connectionId);
    const playerId = this.connectionToPlayer.get(connectionId);
    this.connectionToPlayer.delete(connectionId);
    super.leaveRoom(connectionId);
    if (playerId && room && this.rooms.has(room.roomCode)) {
      await room.engine.dispatch("cuttle:unregister", { clientId: playerId });
      this.broadcastToRoom(room.roomCode);
    }
  }

  onClientDisconnect(connectionId) {
    void this.enqueueRoomOperation(async () => {
      try {
        await this.leaveCuttleRoom(connectionId);
      } finally {
        super.onClientDisconnect(connectionId);
      }
    }).catch((error) => {
      if (this.verbose) console.error("Cuttle disconnect cleanup failed:", error.message);
    });
  }

  async handleRoomMessage(connectionId, msg) {
    if (!["room:create", "room:join", "room:leave"].includes(msg?.cmd)) {
      return super.handleRoomMessage(connectionId, msg);
    }
    return this.enqueueRoomOperation(async () => {
      const handled = { handled: true };
      if (!this.clients.has(connectionId)) return handled;
      if (msg.cmd === "room:leave") {
        await this.leaveCuttleRoom(connectionId);
        return super.handleRoomMessage(connectionId, msg);
      }

      const error = (message) => this.sendToClient(connectionId, {
        cmd: "room:error", message, requestId: msg.requestId,
      });
      const creating = msg.cmd === "room:create";
      const variant = msg.variant === undefined ? "classic" : msg.variant;
      const seats = SEAT_COUNTS.get(variant);
      if (!optionalString(msg.password, 1024) || (creating
        ? !seats ||
          (msg.maxMembers !== undefined &&
            (!Number.isSafeInteger(msg.maxMembers) || msg.maxMembers < seats || msg.maxMembers > 1024)) ||
          (msg.isPrivate !== undefined && typeof msg.isPrivate !== "boolean")
        : typeof msg.roomCode !== "string" || !msg.roomCode.trim() || msg.roomCode.length > 64)) {
        error("Room request failed");
        return handled;
      }

      let roomCode = creating ? undefined : msg.roomCode.toUpperCase().trim();
      if (!creating && !this.rooms.has(roomCode)) {
        error("Room not found");
        return handled;
      }
      if (this.clientRooms.get(connectionId) !== roomCode) {
        await this.leaveCuttleRoom(connectionId);
      }

      const result = creating
        ? await this.createRoom(connectionId, {
            variant, password: msg.password, maxMembers: msg.maxMembers ?? seats + 1, isPrivate: msg.isPrivate,
          })
        : this.joinRoom(connectionId, roomCode, { password: msg.password });
      if (!result.success) {
        error(result.error);
        return handled;
      }

      if (creating) roomCode = result.roomCode;
      const engine = this.rooms.get(roomCode).engine;
      try {
        if (!this.clients.has(connectionId)) {
          await this.leaveCuttleRoom(connectionId);
          return handled;
        }
        await engine.dispatch("cuttle:register", { clientId: connectionId });
        this.connectionToPlayer.set(connectionId, connectionId);
      } catch (err) {
        await this.leaveCuttleRoom(connectionId);
        if (this.verbose) console.error(`[${roomCode}] Registration error:`, err.message);
        error("Room request failed");
        return handled;
      }

      const state = this.getStateForRoom(roomCode, connectionId);
      this.sendToClient(connectionId, {
        cmd: creating ? "room:created" : "room:joined",
        roomCode,
        playerIndex: state.playerIndex,
        state,
      });
      this.broadcastToRoom(roomCode);
      return handled;
    });
  }
}
