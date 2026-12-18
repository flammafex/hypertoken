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

import { randomInt, randomUUID } from "node:crypto";
import { createHumanAdapter, type PlayerAdapter, type PlayerMenu } from "hypertoken-monorepo";
import {
  CUTTLE_SEATS, cuttle, cuttleAction, cuttleDeckSize, cuttleSpectator, seatId,
  type CuttleMatch, type CuttleMoves, type CuttleVariant, type CuttleView,
} from "./CuttleGame.js";
import { cuttleLabel } from "./CuttleMenu.js";

/** The server, never the room request, supplies the permutation or a test seed. */
export async function openCuttleMatch(variant: CuttleVariant, seed?: number): Promise<CuttleMatch> {
  if (seed !== undefined) return cuttle.create({ variant }, { seed });
  const deckOrder = Array.from({ length: cuttleDeckSize(variant) }, (_, i) => i);
  for (let i = deckOrder.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deckOrder[i], deckOrder[j]] = [deckOrder[j], deckOrder[i]];
  }
  return cuttle.create({ variant, deckOrder });
}

interface Binding {
  clientId: string;
  generation: string;
  adapter: PlayerAdapter<PlayerMenu<CuttleView, CuttleMoves>>;
}

function bind(match: CuttleMatch, clientId: string, seat: number): Binding {
  return { clientId, generation: randomUUID(), adapter: createHumanAdapter(match.forPlayer(seatId(seat)), cuttleLabel) };
}

/** Connection state is room-local. All game decisions go through the match's seat adapters. */
export class CuttleTable {
  private seats: (Binding | null)[];
  private spectators = new Set<string>();
  private ready = new Set<number>();
  private history: { playerIndex: number | null; message: string }[] = [];
  private started = false;

  constructor(readonly variant: CuttleVariant, public match: CuttleMatch) {
    this.seats = Array(CUTTLE_SEATS[variant]).fill(null);
  }

  seat(clientId: string) {
    return this.seats.findIndex(b => b?.clientId === clientId);
  }

  join(clientId: string) {
    if (this.seat(clientId) >= 0 || this.spectators.has(clientId)) return;
    const index = this.seats.indexOf(null);
    if (index < 0) this.spectators.add(clientId);
    else this.seats[index] = bind(this.match, clientId, index);
    if (!this.seats.includes(null)) this.started = true;
  }

  leave(clientId: string) {
    this.spectators.delete(clientId);
    const index = this.seat(clientId);
    if (index < 0) return;
    this.seats[index] = null;
    this.ready.clear();
    // Invalidate outstanding decisions even if the replacement sees an identical board.
    for (const b of this.seats) if (b) b.generation = randomUUID();
  }

  private menu(index: number) {
    const binding = this.seats[index];
    if (!binding) return;
    const frame = binding.adapter.observe();
    return { frame, id: `${binding.generation}:${frame.menuId}` };
  }

  snapshot(clientId: string) {
    const playerIndex = this.seat(clientId);
    const menu = this.menu(playerIndex);
    const game = menu?.frame.view ?? cuttleSpectator(this.match.state);
    const gameStarted = this.started && !this.seats.includes(null);
    const choices = gameStarted && menu ? menu.frame.choices : [];
    return {
      playerIndex, menuId: menu?.id,
      validActions: menu && gameStarted ? { [playerIndex]: choices.map(c => cuttleAction(c.move, game.phase)) } : {},
      labels: choices.map(c => c.label),
      _gameState: {
        game, gameStarted, variant: this.variant, numPlayers: this.seats.length,
        players: this.seats.map(Boolean), spectatorCount: this.spectators.size,
        disconnectedSlots: this.started ? this.seats.flatMap((b, i) => b ? [] : [i]) : [],
        readyForNextGame: Object.fromEntries(Array.from(this.ready, i => [i, true])),
        history: this.history.slice(),
      },
    };
  }

  accepts(clientId: string, type: string, payload: { action?: string; menuId?: string }) {
    if (!payload || typeof payload !== "object" || this.seats.includes(null)) return false;
    const index = this.seat(clientId);
    const menu = this.menu(index);
    if (!menu || menu.id !== payload.menuId) return false;
    if (type === "cuttle:ready") {
      return Object.keys(payload).length === 1 && !this.ready.has(index) && menu.frame.status.phase === "finished";
    }
    return type === "cuttle:action" && Object.keys(payload).length === 2 &&
      menu.frame.choices.some(c => cuttleAction(c.move, menu.frame.view.phase) === payload.action);
  }

  async play(clientId: string, action: string) {
    const index = this.seat(clientId);
    const binding = this.seats[index]!;
    const frame = binding.adapter.observe();
    const choice = frame.choices.find(c => cuttleAction(c.move, frame.view.phase) === action)!;
    const result = await binding.adapter.play(frame.menuId, choice.index);
    if (result.status !== "accepted") throw new Error("Decision failed");
    const message = binding.adapter.observe().view.lastAction!;
    // A pass would otherwise name a player holding a Nine.
    const privatePass = frame.view.phase === "royal_response" && action === "pass";
    this.history.push({ playerIndex: privatePass ? null : index, message });
  }

  async readyUp(clientId: string, create: () => Promise<CuttleMatch>) {
    if (this.ready.size + 1 < this.seats.length) {
      this.ready.add(this.seat(clientId));
      return;
    }
    // Publish the replacement only after the entire new deal and all bindings succeed.
    const next = await create();
    try {
      this.seats = this.seats.map((b, i) => bind(next, b!.clientId, i));
    } catch (error) {
      await next.close();
      throw error;
    }
    const previous = this.match;
    this.match = next;
    this.history = [];
    this.ready.clear();
    return previous;
  }
}
