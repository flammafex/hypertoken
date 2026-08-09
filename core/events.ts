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
/*
 * core/events.ts
 */
import { generateId } from "./crypto.js";
// Define a generic handler type
export type EventHandler = (payload: IEvent) => unknown;

export interface IEvent {
  id?: string;
  type: string;
  payload: any;
  ts: number;
  source?: string;
}

export class Emitter {
  // Map event names to sets of handlers
  protected _events: Record<string, Set<EventHandler>> = {};
  private _handlingListenerError = false;

  constructor() { 
    this._events = {}; 
  }
  
  on(type: string, fn: EventHandler): this {
    if (!this._events[type]) this._events[type] = new Set();
    this._events[type].add(fn);
    return this;
  }
  
  off(type: string, fn: EventHandler): this {
    if (this._events[type]) this._events[type].delete(fn);
    return this;
  }
  
  once(type: string, fn: EventHandler): this {
    const wrapper: EventHandler = (evt) => {
      const result = fn(evt);
      this.off(type, wrapper);
      return result;
    };
    return this.on(type, wrapper);
  }
  
  emit(type: string, payload: any = {}): boolean {
    // Do not allow an error listener (or a failure while reporting one) to
    // recursively generate more error events on this emitter.
    if (type === "error" && this._handlingListenerError) return true;

    // Always create a structured event object
    const evt: IEvent = (payload && payload.type && payload.payload !== undefined)
      ? payload  // already an event object
      : {
          id: generateId(),
          type,
          payload,
          ts: Date.now()
        };

    const isErrorEvent = type === "error";
    if (isErrorEvent) this._handlingListenerError = true;
    try {
      // Dispatch to type-specific listeners
      if (this._events[type]) {
        for (const fn of this._events[type]) this._invoke(fn, evt);
      }
      // Dispatch to wildcard listeners
      if (this._events["*"]) {
        for (const fn of this._events["*"]) this._invoke(fn, evt);
      }
    } finally {
      if (isErrorEvent) this._handlingListenerError = false;
    }
    return true;
  }

  /**
   * Invoke a single listener in isolation. A throwing listener must not abort
   * the remaining listeners nor propagate synchronously out of `emit` — doing
   * so would corrupt the dispatch outcome (e.g. a component-level emit inside
   * a `session.change` chain would make the whole action appear to fail even
   * though the document mutation already committed). Instead the error is
   * surfaced as an `"error"` event on this emitter (guarded against recursion)
   * so it is observable without affecting the synchronous caller or crashing
   * the process.
   */
  private _invoke(fn: EventHandler, evt: IEvent): void {
    try {
      const result = fn(evt);
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        // Observe returned thenables so rejected async listeners are routed
        // through the same guarded path without becoming unhandled rejections.
        void Promise.resolve(result).catch(err => this._handleListenerFailure(err, evt));
      }
    } catch (err) {
      // Surface the listener error via the event system rather than re-throwing
      // it asynchronously (which would crash the process as an uncaught error).
      // Guard against recursion: if an "error" listener itself throws, swallow it.
      this._handleListenerFailure(err, evt);
    }
  }

  private _handleListenerFailure(error: unknown, sourceEvent: IEvent): void {
    if (sourceEvent.type === "error") return;
    this._reportListenerError(error, sourceEvent);
  }

  private _reportListenerError(error: unknown, sourceEvent: IEvent): void {
    if (this._handlingListenerError) return;

    const errorEvent: IEvent = {
      id: generateId(),
      type: "error",
      payload: {
        error,
        source: sourceEvent.type,
        event: sourceEvent,
      },
      ts: Date.now(),
    };

    this._handlingListenerError = true;
    try {
      if (this._events["error"]) {
        for (const fn of this._events["error"]) this._invoke(fn, errorEvent);
      }
      if (this._events["*"]) {
        for (const fn of this._events["*"]) this._invoke(fn, errorEvent);
      }
    } finally {
      this._handlingListenerError = false;
    }
  }
}
