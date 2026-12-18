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

import { RoomAuthoritativeServer, type RoomAuthoritativeServerOptions, type RoomInfo } from "hypertoken-monorepo/network";
import { CUTTLE_SEATS, type CuttleMatch, type CuttleVariant } from "./CuttleGame.js";
import { CuttleTable, openCuttleMatch } from "./CuttleTable.js";

function isVariant(value: unknown): value is CuttleVariant {
  return typeof value === "string" && Object.hasOwn(CUTTLE_SEATS, value);
}

/** One authoritative match per room. A connection can hold at most one seat. */
export class CuttleRoomServer extends RoomAuthoritativeServer {
  readonly tables = new Map<string, CuttleTable>();
  private readonly connections = new Map<string, Promise<void>>();
  private readonly closing = new Set<Promise<void>>();
  openMatch: (variant: CuttleVariant) => Promise<CuttleMatch>;

  constructor(options: RoomAuthoritativeServerOptions & { seed?: number } = {}) {
    super(options);
    this.openMatch = variant => openCuttleMatch(variant, options.seed);
    this.createRoomEngine = async (roomCode, variant = "classic") => {
      if (!isVariant(variant)) throw new TypeError("Unknown Cuttle variant");
      const match = await this.openMatch(variant);
      this.tables.set(roomCode, new CuttleTable(variant, match));
      return match.engine;
    };
    this.on("room:deleted", ({ payload: { roomCode } }) => {
      const table = this.tables.get(roomCode);
      if (!table) return;
      this.tables.delete(roomCode);
      const cleanup = this.closeMatch(table.match);
      this.closing.add(cleanup);
      void cleanup.then(() => this.closing.delete(cleanup));
    });
  }

  private async closeMatch(match: CuttleMatch) {
    try {
      await match.whenIdle();
      await match.close();
    } catch (error) {
      this.emit("room:cleanupError", { error });
    }
  }

  protected override getStateForRoom(roomCode: string, clientId: string) {
    const table = this.tables.get(roomCode);
    if (!table || !this.clients.has(clientId) || this.clientRooms.get(clientId) !== roomCode) return null;
    return { roomCode, ...table.snapshot(clientId) };
  }

  protected override beforeDispatch(clientId: string, type: string, payload: any) {
    const code = this.clientRooms.get(clientId);
    const table = code ? this.tables.get(code) : undefined;
    return this.clients.has(clientId) && !!table?.accepts(clientId, type, payload);
  }

  protected override async dispatchRoomAction(room: RoomInfo, clientId: string, type: string, payload: any) {
    const table = this.tables.get(room.roomCode)!;
    if (type === "cuttle:action") {
      await table.play(clientId, payload.action);
    } else {
      const previous = await table.readyUp(clientId, () => this.openMatch(table.variant));
      if (previous) {
        this.bindRoomEngine(room, table.match.engine);
        await this.closeMatch(previous);
      }
    }
    return { ok: true } as const;
  }

  // A switch leaves one queue before joining the other. Never hold two room
  // locks, even when a socket closes during asynchronous creation.
  private async inOrder<T>(clientId: string, operation: () => Promise<T>) {
    const pending = this.connections.get(clientId) ?? Promise.resolve();
    const result = pending.then(operation);
    const tail = result.then(() => {}, () => {});
    this.connections.set(clientId, tail);
    try { return await result; }
    finally { if (this.connections.get(clientId) === tail) this.connections.delete(clientId); }
  }

  protected override handleDispatch(clientId: string, type: string, payload: any, requestId?: string | number) {
    return this.inOrder(clientId, () => super.handleDispatch(clientId, type, payload, requestId));
  }

  private async leaveCuttleRoom(clientId: string) {
    const code = this.clientRooms.get(clientId);
    if (!code) return;
    await this.runInRoom(code, () => {
      this.tables.get(code)?.leave(clientId);
      super.leaveRoom(clientId);
      this.broadcastToRoom(code);
    });
  }

  protected override onClientDisconnect(clientId: string) {
    void this.inOrder(clientId, async () => {
      await this.leaveCuttleRoom(clientId);
      super.onClientDisconnect(clientId);
    }).catch(error => this.emit("room:cleanupError", { error }));
  }

  protected override async handleRoomMessage(clientId: string, msg: any) {
    if (!["room:create", "room:join", "room:leave"].includes(msg?.cmd)) {
      return super.handleRoomMessage(clientId, msg);
    }
    return this.inOrder(clientId, async () => {
      const handled = { handled: true };
      if (!this.clients.has(clientId)) return handled;
      if (msg.cmd === "room:leave") {
        await this.leaveCuttleRoom(clientId);
        this.sendToClient(clientId, { cmd: "room:left" }, "room:left");
        return handled;
      }
      const error = (message?: string) => {
        this.sendToClient(clientId, { cmd: "room:error", message, requestId: msg.requestId });
        return handled;
      };
      const creating = msg.cmd === "room:create";
      const variant = msg.variant === undefined ? "classic" : msg.variant;
      const seats = isVariant(variant) ? CUTTLE_SEATS[variant] : 0;
      if ((msg.password !== undefined && (typeof msg.password !== "string" || msg.password.length > 1024)) ||
          (creating ? !seats ||
            (msg.maxMembers !== undefined && (!Number.isSafeInteger(msg.maxMembers) || msg.maxMembers < seats || msg.maxMembers > 1024)) ||
            (msg.isPrivate !== undefined && typeof msg.isPrivate !== "boolean")
            : typeof msg.roomCode !== "string" || !msg.roomCode.trim() || msg.roomCode.length > 64)) {
        return error("Room request failed");
      }
      let roomCode: string = creating ? "" : msg.roomCode.toUpperCase().trim();
      if (!creating && !this.rooms.has(roomCode)) return error("Room not found");
      if (this.clientRooms.get(clientId) !== roomCode) await this.leaveCuttleRoom(clientId);
      if (creating) {
        const result = await this.createRoom(clientId, {
          variant, password: msg.password, maxMembers: msg.maxMembers ?? seats + 1, isPrivate: msg.isPrivate,
        });
        if (!result.success || !result.roomCode) return error(result.error);
        roomCode = result.roomCode;
      }
      return this.runInRoom(roomCode, () => {
        if (!this.clients.has(clientId)) return handled; // disconnect cleanup is already queued
        if (!creating) {
          const result = this.joinRoom(clientId, roomCode, { password: msg.password });
          if (!result.success) return error(result.error);
        }
        this.tables.get(roomCode)!.join(clientId);
        const state = this.getStateForRoom(roomCode, clientId)!;
        this.sendToClient(clientId, {
          cmd: creating ? "room:created" : "room:joined", roomCode, playerIndex: state.playerIndex, state,
        });
        this.broadcastToRoom(roomCode);
        return handled;
      });
    });
  }

  override async stop() {
    super.stop();
    await Promise.all(this.connections.values());
    await Promise.all(Array.from(this.tables.keys(), code => this.runInRoom(code, () => {
      this.roomManager.deleteRoom(code);
    })));
    this.clientRooms.clear();
    await Promise.all(this.closing);
  }
}
