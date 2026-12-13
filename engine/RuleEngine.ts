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
 * engine/RuleEngine.ts
 */
// @ts-ignore
import { Script } from "./Script.js";
import { Action } from "./Action.js";
import { Engine } from "./Engine.js";

export type RuleCondition = (engine: Engine, lastAction?: Action | null) => boolean | PromiseLike<boolean>;
export type RuleSequence = any; 

export interface Rule {
  name: string;
  condition: RuleCondition;
  sequence: RuleSequence;
  priority: number;
  once: boolean;
  // 'fired' is now tracked in CRDT, not locally
}

export class RuleEngine {
  engine: Engine;
  rules: Rule[];
  debug: boolean;

  constructor(engine: Engine) {
    this.engine = engine;
    this.rules = [];
    this.debug = false;

    // Initialize CRDT state directly: construction is not a public action
    // lifecycle and must not add rule initialization to Engine history.
    if (!this.engine.session.state.rules) {
      this.engine.session.change("init rules", (doc: any) => {
        doc.rules = { fired: {} };
      });
    }

    // Attach post-action evaluation hook
    // @ts-ignore
    this.engine?.on("engine:action", (e: any) => this.evaluate(e?.payload?.payload || e?.payload));
  }

  addRule(name: string, condition: RuleCondition, sequence: RuleSequence, { priority = 0, once = false } = {}): this {
    this.rules.push({ name, condition, sequence, priority, once });
    this.rules.sort((a, b) => b.priority - a.priority);
    if (this.debug) console.log(`📜 Rule added: ${name}`);
    return this;
  }

  clear(): this {
    this.rules = [];
    this.engine?.emit("rule:cleared");
    return this;
  }

  private _queue: Array<{ lastAction: Action | null; resolve: () => void }> = [];
  private _draining = false;
  private _idleWaiters: Array<() => void> = [];
  private _reservedOnce = new Set<string>();

  async evaluate(lastAction: Action | null = null): Promise<void> {
    return new Promise<void>((resolve) => {
      this._queue.push({ lastAction, resolve });
      this._drain();
    });
  }

  get isIdle(): boolean {
    return !this._draining && this._queue.length === 0;
  }

  /** Resolve after this job and all rule-generated cascades are idle. */
  whenIdle(): Promise<void> {
    if (this.isIdle) return Promise.resolve();
    return new Promise<void>((resolve) => this._idleWaiters.push(resolve));
  }

  private _drain(): void {
    if (this._draining) return;
    this._draining = true;
    void this._drainQueue();
  }

  private async _drainQueue(): Promise<void> {
    try {
      while (this._queue.length > 0) {
        const job = this._queue.shift()!;
        try {
          await this._evaluateJob(job.lastAction);
        } catch (err) {
          this._emitRuleError(undefined, err);
        } finally {
          job.resolve();
        }
      }
    } finally {
      this._draining = false;
      if (this._queue.length > 0) {
        this._drain();
      } else {
        const waiters = this._idleWaiters.splice(0);
        for (const resolve of waiters) resolve();
      }
    }
  }

  private async _evaluateJob(lastAction: Action | null): Promise<void> {
    // Refresh from the CRDT for every queued job. Earlier jobs or remote peers
    // may have claimed a once rule since this job was enqueued.
    const firedRules = this.engine.session.state.rules?.fired || {};

    for (const rule of this.rules) {
      if (rule.once && (this._hasFired(firedRules, rule.name) || this._reservedOnce.has(rule.name))) {
        continue;
      }

      let shouldFire = false;
      try {
        shouldFire = !!(await rule.condition(this.engine, lastAction));
      } catch (err) {
        this._emitRuleError(rule.name, err);
        continue;
      }
      if (!shouldFire) continue;
      if (this.debug) console.log(`⚡ Rule triggered: ${rule.name}`);

      if (rule.once) {
        // Reserve before the public claim awaits so reentrant jobs cannot
        // perform a second local claim for this rule.
        this._reservedOnce.add(rule.name);
        let claimed = false;
        try {
          claimed = await this.engine.dispatch("rule:markFired", {
            name: rule.name,
            timestamp: Date.now(),
          });
        } catch (err) {
          this._reservedOnce.delete(rule.name);
          this._emitRuleError(rule.name, err);
          continue;
        }
        if (!claimed) {
          this._reservedOnce.delete(rule.name);
          continue;
        }
      }

      try {
        await this._execute(rule.sequence);
        this.engine.emit("rule:triggered", { payload: { name: rule.name } });
      } catch (err) {
        this._emitRuleError(rule.name, err);
      } finally {
        if (rule.once) this._reservedOnce.delete(rule.name);
      }
    }
  }

  private _hasFired(firedRules: any, name: string): boolean {
    return !!firedRules && Object.prototype.hasOwnProperty.call(firedRules, name);
  }

  private _emitRuleError(name: string | undefined, error: unknown): void {
    this.engine.emit("rule:error", {
      payload: { ...(name === undefined ? {} : { name }), error },
    });
  }

  async _execute(seq: RuleSequence): Promise<void> {
    if (!seq) return;

    if (seq instanceof Script) {
      await seq.run(this.engine);
    } else if (Array.isArray(seq)) {
      for (const step of seq) {
        const act = step instanceof Action ? step : new Action(step.type, step.payload);
        await this.engine.dispatch(act.type, act.payload);
      }
    } else if (seq instanceof Action) {
      await this.engine.dispatch(seq.type, seq.payload);
    } else if (typeof seq === "function") {
      await seq(this.engine);
    } else {
      console.warn("RuleEngine: unrecognized sequence type", seq);
    }
  }

  toJSON(): any {
    return {
      rules: this.rules.map(({ name, priority, once }) => ({ name, priority, once })),
      fired: this.engine.session.state.rules?.fired || {}
    };
  }
}
