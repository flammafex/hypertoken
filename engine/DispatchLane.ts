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

import type { Action } from "./Action.js";
import { MoveRejection, snapshot } from "./gameData.js";

export type DispatchErrorCode = "UNKNOWN_ACTION" | "ACTION_HANDLER_ERROR";

export class DispatchError extends Error {
  readonly name = "DispatchError";
  constructor(
    readonly code: DispatchErrorCode, message: string, readonly actionId: string,
    cause?: unknown, public stateMayHaveChanged = false,
  ) {
    super(message, cause === undefined ? undefined : { cause });
  }
}

interface Cascades {
  readonly isIdle: boolean;
  whenIdle(): Promise<void>;
}

export const dispatchRevision = Symbol("dispatchRevision");

/** One public dispatch boundary. Only document hosts supply publication hooks. */
export class DispatchLane {
  private active = 0;
  private revision = 0;
  private closed = false;
  private readonly waiters: Array<() => void> = [];

  constructor(
    private readonly state: () => unknown,
    private readonly cascades?: () => Cascades | undefined,
  ) {}

  get isClosed() { return this.closed; }
  get isDispatching() { return this.active > 0; }
  get isIdle() { return !this.active && this.cascades?.()?.isIdle !== false; }
  get [dispatchRevision]() { return this.revision; }

  invalidate() { this.revision++; }
  close() {
    this.closed = true;
    this.invalidate();
  }

  async whenIdle() {
    while (!this.isIdle) {
      if (this.active) await new Promise<void>(resolve => this.waiters.push(resolve));
      else await this.cascades?.()?.whenIdle();
    }
  }

  async dispatch<T>(
    action: Action, decision: boolean,
    apply: (alone: boolean) => T | PromiseLike<T>,
    publish?: (alone: boolean) => void,
    failure?: (error: DispatchError) => void,
  ): Promise<T> {
    const alone = this.active++ === 0;
    try {
      const before = this.state();
      let result: T;
      try {
        if (this.closed) throw new Error("Engine is closed.");
        if (decision) {
          if (!alone || this.cascades?.()?.isIdle === false) {
            throw new MoveRejection("BUSY", "A move, action or rule is already resolving.");
          }
          action.payload = snapshot(action.payload);
        }
        // Preserve synchronous registry publication before dispatch returns.
        const value = apply(alone);
        result = value && typeof (value as PromiseLike<T>).then === "function" ? await value : value as T;
      } catch (err) {
        const error = err instanceof DispatchError ? err : new DispatchError(
          "ACTION_HANDLER_ERROR", err instanceof Error ? err.message : String(err), action.id, err,
        );
        error.stateMayHaveChanged = this.state() !== before;
        failure?.(error);
        throw error;
      }
      // Accepted no-ops also invalidate choices. This is independent of undo
      // history, position bytes, recording and the seat's visible menu ID.
      this.invalidate();
      publish?.(this.active === 1);
      return result;
    } finally {
      if (--this.active === 0 && this.waiters.length) {
        for (const resolve of this.waiters.splice(0)) resolve();
      }
    }
  }
}
