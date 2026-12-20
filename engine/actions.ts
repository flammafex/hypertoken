/*
 * Copyright 2025 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * ActionRegistry - Complete set of game actions
 */

import { Engine } from "./Engine.js";
import { IActionPayload, IToken } from "../core/types.js";
import { Stack } from "../core/Stack.js";
import { Source } from "../core/Source.js";
import { shuffleArray } from "../core/random.js";
import { isPlainObject } from "./gameData.js";
import { reconcileValue } from "./stateReconciliation.js";
import type { IEngineAgent } from "./types.js";
import type {
  StackInsertAtPayload, StackSwapPayload, StackDiscardPayload,
  SpacePlacePayload, SpaceRemovePayload, SpaceMovePayload, SpaceFlipPayload,
  SpaceCreateZonePayload, SpaceDeleteZonePayload, SpaceClearZonePayload,
  SpaceLockZonePayload, SpaceShuffleZonePayload, SpaceFanZonePayload,
  SpaceSpreadZonePayload, SpaceStackZonePayload, SpaceTransferZonePayload,
  SourceShufflePayload, SourceAddStackPayload, SourceRemoveStackPayload,
  AgentCreatePayload, AgentRemovePayload, AgentSetActivePayload,
  AgentGiveResourcePayload, AgentTakeResourcePayload,
  AgentAddTokenPayload, AgentRemoveTokenPayload, AgentGetPayload,
  AgentTransferResourcePayload, AgentTransferTokenPayload,
  AgentStealResourcePayload, AgentStealTokenPayload,
  AgentTradePayload, AgentDrawCardsPayload, AgentDiscardCardsPayload, AgentSetMetaPayload,
  GameNextPhasePayload, GameSetPropertyPayload, GameMergeStatePayload, GameSetStatePayload,
  GameLoopInitPayload, GameLoopStopPayload, GameNextTurnPayload,
  GameSetPhasePayload, GameSetMaxTurnsPayload, GameSetActiveAgentPayload,
  RuleMarkFiredPayload,
  TokenTransformPayload, TokenAttachPayload, TokenDetachPayload,
  TokenMergePayload, TokenSplitPayload,
} from "./payloads.js";

/**
 * Execution context for mutations performed by a registered action.
 *
 * `mutate()` deliberately invokes another registry handler without creating a
 * public Action lifecycle. The outer dispatch still owns history, policies,
 * rules, and failure reporting.
 */
export interface ActionExecutionContext {
  readonly mutate: (type: string, payload?: IActionPayload) => unknown;
}

export type ActionHandler = (engine: Engine, payload?: any, context?: ActionExecutionContext) => unknown;

export interface ActionRegistryType {
  [key: string]: ActionHandler;
}

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  GUARD HELPERS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

function requireStack(engine: Engine): asserts engine is Engine & { stack: NonNullable<Engine["stack"]> } {
  if (!engine.stack) throw new Error("No stack attached to engine");
}

function requireSpace(engine: Engine): void {
  if (!engine.space) throw new Error("No space attached to engine");
}

function requireSource(engine: Engine): asserts engine is Engine & { source: NonNullable<Engine["source"]> } {
  if (!engine.source) throw new Error("No source attached to engine");
}

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  BASE ACTIONS (Original 5)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  STACK ACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

const StackActions: ActionRegistryType = {
  "stack:draw": (engine, { count = 1 } = {}) => {
    requireStack(engine);
    return engine.stack.draw(count);
  },
  "stack:peek": (engine, { count = 1 } = {}) => {
    requireStack(engine);
    // Materialize: slicing/reversing a live Automerge list proxy leaks proxies.
    return JSON.parse(JSON.stringify(engine.stack.tokens.slice(-count).reverse()));
  },
  "stack:shuffle": (engine, { seed = null } = {}) => {
    requireStack(engine);
    engine.stack.shuffle(seed ?? undefined);
  },
  "stack:burn": (engine, { count = 1 } = {}) => {
    requireStack(engine);
    return engine.stack.burn(count);
  },
  "stack:reset": (engine) => {
    requireStack(engine);
    engine.stack.reset();
  },
  "stack:cut": (engine, { position = 0 } = {}) => {
    requireStack(engine);
    engine.stack.cut(position);
  },
  "stack:insertAt": (engine, { position = 0, card } = {} as StackInsertAtPayload) => {
    requireStack(engine);
    if (!card) throw new Error("card required");
    engine.stack.insertAt(card, position);
  },
  "stack:removeAt": (engine, { position = 0 } = {}) => {
    requireStack(engine);
    return engine.stack.removeAt(position);
  },
  "stack:swap": (engine, { i, j } = {} as StackSwapPayload) => {
    requireStack(engine);
    engine.stack.swap(i, j);
  },
  "stack:reverse": (engine) => {
    requireStack(engine);
    engine.stack.reverseRange(0, engine.stack.size - 1);
  },
  "stack:discard": (engine, { card } = {} as StackDiscardPayload) => {
    requireStack(engine);
    if (!card) throw new Error("card required");
    return engine.stack.discard(card);
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  SPACE ACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

const SpaceActions: ActionRegistryType = {
  "space:place": (engine, { zone, card, opts = {} } = {} as SpacePlacePayload) => {
    requireSpace(engine);
    if (!zone) throw new Error("zone required");
    if (!card) throw new Error("card required");
    return engine.space.place(zone, card, opts);
  },
  "space:remove": (engine, { zone, placementId } = {} as SpaceRemovePayload) => {
    requireSpace(engine);
    engine.space.remove(zone, placementId);
  },
  "space:move": (engine, { fromZone, toZone, placementId, x, y } = {} as SpaceMovePayload) => {
    requireSpace(engine);
    engine.space.move(fromZone, toZone, placementId, { x, y });
  },
  "space:flip": (engine, { zone, placementId, faceUp } = {} as SpaceFlipPayload) => {
    requireSpace(engine);
    engine.space.flip(zone, placementId, faceUp);
  },
  "space:createZone": (engine, { name, label, x, y } = {} as SpaceCreateZonePayload) => {
    requireSpace(engine);
    engine.space.createZone(name, { label, x, y });
  },
  "space:deleteZone": (engine, { name } = {} as SpaceDeleteZonePayload) => {
    requireSpace(engine);
    engine.space.deleteZone(name);
  },
  "space:clearZone": (engine, { zone } = {} as SpaceClearZonePayload) => {
    requireSpace(engine);
    engine.space.clearZone(zone);
  },
  "space:lockZone": (engine, { zone, locked = true } = {} as SpaceLockZonePayload) => {
    requireSpace(engine);
    engine.space.lockZone(zone, locked);
  },
  "space:shuffleZone": (engine, { zone, seed } = {} as SpaceShuffleZonePayload) => {
    requireSpace(engine);
    engine.space.shuffleZone(zone, seed);
  },
  "space:fanZone": (engine, { zone, ...opts } = {} as SpaceFanZonePayload) => {
    requireSpace(engine);
    engine.space.fan(zone, opts);
  },
  "space:spreadZone": (engine, { zone, pattern, angleStep, radius } = {} as SpaceSpreadZonePayload) => {
    requireSpace(engine);
    engine.space.spreadZone(zone, { pattern, angleStep, radius });
  },
  "space:stackZone": (engine, { zone } = {} as SpaceStackZonePayload) => {
    requireSpace(engine);
    engine.space.stackZone(zone);
  },
  "space:transferZone": (engine, { fromZone, toZone } = {} as SpaceTransferZonePayload) => {
    requireSpace(engine);
    return engine.space.transferZone(fromZone, toZone);
  },
  "space:clear": (engine) => {
    requireSpace(engine);
    engine.space.clear();
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  SOURCE ACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

const SourceActions: ActionRegistryType = {
  "source:draw": (engine, { count = 1 } = {}) => {
    requireSource(engine);
    return engine.source.draw(count);
  },
  "source:shuffle": (engine, { seed } = {} as SourceShufflePayload) => {
    requireSource(engine);
    engine.source.shuffle(seed);
  },
  "source:burn": (engine, { count = 1 } = {}) => {
    requireSource(engine);
    return engine.source.burn(count);
  },
  "source:addStack": (engine, { stack } = {} as SourceAddStackPayload) => {
    requireSource(engine);
    if (!stack) throw new Error("stack required");
    engine.source.addStack(stack);
  },
  "source:removeStack": (engine, { stack, stackId } = {} as SourceRemoveStackPayload) => {
    requireSource(engine);
    if (stackId !== undefined) {
      engine.source.removeStackById(stackId);
      return;
    }
    if (!stack) throw new Error("stack or stackId required");
    engine.source.removeStack(stack);
  },
  "source:reset": (engine) => {
    requireSource(engine);
    engine.source.reset();
  },
  "source:inspect": (engine) => {
    requireSource(engine);
    return engine.source.inspect();
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  AGENT ACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

function getAgentMap(engine: Engine): Record<string, IEngineAgent> {
  return (engine.session.state as any).agents ?? {};
}

function findAgent(engine: Engine, name: string): IEngineAgent {
  const agent = getAgentMap(engine)[name];
  if (!agent) throw new Error(`Agent "${name}" not found`);
  return agent;
}

const AgentActions: ActionRegistryType = {
  "agent:create": (engine, { id, name, meta } = {} as AgentCreatePayload) => {
    if (!name) throw new Error("name required");
    if (getAgentMap(engine)[name]) throw new Error(`Agent "${name}" already exists`);
    const agent: IEngineAgent = {
      id: id ?? `agent-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name,
      meta: meta ?? {},
      active: true,
      resources: {},
      inventory: [],
    };
    engine.session.change("agent:create", (doc: any) => {
      if (!doc.agents) doc.agents = {};
      doc.agents[name] = agent;
    });
    return agent;
  },
  "agent:remove": (engine, { name } = {} as AgentRemovePayload) => {
    if (!getAgentMap(engine)[name]) throw new Error(`Agent "${name}" not found`);
    engine.session.change("agent:remove", (doc: any) => {
      if (doc.agents) delete doc.agents[name];
    });
  },
  "agent:setActive": (engine, { name, active = true } = {} as AgentSetActivePayload) => {
    findAgent(engine, name); // validate existence
    engine.session.change("agent:setActive", (doc: any) => {
      if (doc.agents?.[name]) doc.agents[name].active = active;
    });
  },
  "agent:giveResource": (engine, { name, resource, amount = 1 } = {} as AgentGiveResourcePayload) => {
    findAgent(engine, name); // validate existence
    engine.session.change("agent:giveResource", (doc: any) => {
      if (!doc.agents?.[name]) return;
      if (!doc.agents[name].resources) doc.agents[name].resources = {};
      doc.agents[name].resources[resource] = (doc.agents[name].resources[resource] ?? 0) + amount;
    });
  },
  "agent:takeResource": (engine, { name, resource, amount = 1 } = {} as AgentTakeResourcePayload) => {
    findAgent(engine, name); // validate existence
    engine.session.change("agent:takeResource", (doc: any) => {
      if (!doc.agents?.[name]) return;
      if (!doc.agents[name].resources) doc.agents[name].resources = {};
      doc.agents[name].resources[resource] = Math.max(0, (doc.agents[name].resources[resource] ?? 0) - amount);
    });
  },
  "agent:addToken": (engine, { name, token } = {} as AgentAddTokenPayload) => {
    findAgent(engine, name); // validate existence
    engine.session.change("agent:addToken", (doc: any) => {
      if (!doc.agents?.[name]) return;
      if (!doc.agents[name].inventory) doc.agents[name].inventory = [];
      doc.agents[name].inventory.push(token);
    });
  },
  "agent:removeToken": (engine, { name, tokenId } = {} as AgentRemoveTokenPayload) => {
    const agent = findAgent(engine, name);
    const idx = (agent.inventory ?? []).findIndex((t: IToken) => t.id === tokenId);
    if (idx === -1) throw new Error(`Token "${tokenId}" not found in agent "${name}"`);
    const removed = agent.inventory[idx];
    engine.session.change("agent:removeToken", (doc: any) => {
      if (!doc.agents?.[name]?.inventory) return;
      const i = doc.agents[name].inventory.findIndex((t: IToken) => t.id === tokenId);
      if (i !== -1) doc.agents[name].inventory.splice(i, 1);
    });
    // Materialize: `removed` is a live Automerge proxy from the agent map.
    return JSON.parse(JSON.stringify(removed));
  },
  "agent:get": (engine, { name } = {} as AgentGetPayload) => {
    // Materialize: findAgent returns a live Automerge proxy graph.
    return JSON.parse(JSON.stringify(findAgent(engine, name)));
  },
  "agent:getAll": (engine) => {
    // Materialize: engine._agents is a proxy graph.
    return JSON.parse(JSON.stringify(engine._agents));
  },
  "agent:transferResource": (engine, { from, to, resource, amount = 1 } = {} as AgentTransferResourcePayload) => {
    const fromAgent = findAgent(engine, from);
    findAgent(engine, to);
    const fromVal = fromAgent.resources?.[resource] ?? 0;
    if (fromVal < amount) {
      throw new Error(`Agent '${from}' has ${fromVal} ${resource} but ${amount} requested`);
    }
    engine.session.change("agent:transferResource", (doc: any) => {
      if (!doc.agents) return;
      if (!doc.agents[from].resources) doc.agents[from].resources = {};
      if (!doc.agents[to].resources) doc.agents[to].resources = {};
      doc.agents[from].resources[resource] = (doc.agents[from].resources[resource] ?? 0) - amount;
      doc.agents[to].resources[resource] = (doc.agents[to].resources[resource] ?? 0) + amount;
      if (!doc.transactions) doc.transactions = [];
      doc.transactions.push({ type: "resource_transfer", from, to, resource, amount, timestamp: Date.now() });
    });
  },
  "agent:transferToken": (engine, { from, to, tokenId } = {} as AgentTransferTokenPayload) => {
    const src = findAgent(engine, from);
    findAgent(engine, to);
    const idx = (src.inventory ?? []).findIndex((t: IToken) => t.id === tokenId);
    if (idx === -1) throw new Error(`Token "${tokenId}" not found in agent "${from}"`);
    engine.session.change("agent:transferToken", (doc: any) => {
      if (!doc.agents) return;
      const i = doc.agents[from].inventory.findIndex((t: IToken) => t.id === tokenId);
      if (i !== -1) {
        const [moved] = doc.agents[from].inventory.splice(i, 1);
        if (!doc.agents[to].inventory) doc.agents[to].inventory = [];
        // Automerge rejects pushing a proxy that still belongs to the document;
        // materialize a plain copy before pushing.
        doc.agents[to].inventory.push(JSON.parse(JSON.stringify(moved)));
      }
      if (!doc.transactions) doc.transactions = [];
      doc.transactions.push({ type: "token_transfer", from, to, token: tokenId, timestamp: Date.now() });
    });
  },
  "agent:stealResource": (engine, { from, to, resource, amount = 1 } = {} as AgentStealResourcePayload) => {
    const src = findAgent(engine, from);
    findAgent(engine, to);
    const available = src.resources?.[resource] ?? 0;
    const stolen = Math.min(amount, available);
    engine.session.change("agent:stealResource", (doc: any) => {
      if (!doc.agents) return;
      if (!doc.agents[from].resources) doc.agents[from].resources = {};
      if (!doc.agents[to].resources) doc.agents[to].resources = {};
      doc.agents[from].resources[resource] = available - stolen;
      doc.agents[to].resources[resource] = (doc.agents[to].resources[resource] ?? 0) + stolen;
      if (!doc.transactions) doc.transactions = [];
      doc.transactions.push({ type: "steal_resource", from, to, resource, amount: stolen, timestamp: Date.now() });
    });
  },
  "agent:stealToken": (engine, { from, to, tokenId } = {} as AgentStealTokenPayload) => {
    const src = findAgent(engine, from);
    findAgent(engine, to);
    const idx = (src.inventory ?? []).findIndex((t: IToken) => t.id === tokenId);
    if (idx === -1) throw new Error(`Token "${tokenId}" not found in agent "${from}"`);
    engine.session.change("agent:stealToken", (doc: any) => {
      if (!doc.agents) return;
      const i = doc.agents[from].inventory.findIndex((t: IToken) => t.id === tokenId);
      if (i !== -1) {
        const [moved] = doc.agents[from].inventory.splice(i, 1);
        if (!doc.agents[to].inventory) doc.agents[to].inventory = [];
        // Automerge rejects pushing a proxy that still belongs to the document;
        // materialize a plain copy before pushing.
        doc.agents[to].inventory.push(JSON.parse(JSON.stringify(moved)));
      }
      if (!doc.transactions) doc.transactions = [];
      doc.transactions.push({ type: "steal_token", from, to, token: tokenId, timestamp: Date.now() });
    });
  },
  "agent:trade": (engine, { agent1, agent2, offer1, offer2 } = {} as AgentTradePayload) => {
    findAgent(engine, agent1);
    findAgent(engine, agent2);
    // Snapshot JSON state for validation (Automerge proxy-safe).
    const state = JSON.parse(JSON.stringify(engine.session.state)) as any;
    const a1 = state.agents?.[agent1];
    const a2 = state.agents?.[agent2];
    const a1Inv: IToken[] = a1?.inventory ?? [];
    const a2Inv: IToken[] = a2?.inventory ?? [];
    const a1Res: Record<string, number> = a1?.resources ?? {};
    const a2Res: Record<string, number> = a2?.resources ?? {};
    // Validate offer1 (agent1 gives): token presence + resource sufficiency.
    if (offer1?.token && !a1Inv.some((t: IToken) => t.id === offer1.token.id)) {
      throw new Error(`Token "${offer1.token.id}" not in ${agent1}'s inventory`);
    }
    if (typeof offer1?.amount === "number" && offer1.resource) {
      const bal = a1Res[offer1.resource] ?? 0;
      if (bal < offer1.amount) throw new Error(`Agent "${agent1}" has ${bal} ${offer1.resource} but ${offer1.amount} requested`);
    }
    // Validate offer2 (agent2 gives).
    if (offer2?.token && !a2Inv.some((t: IToken) => t.id === offer2.token.id)) {
      throw new Error(`Token "${offer2.token.id}" not in ${agent2}'s inventory`);
    }
    if (typeof offer2?.amount === "number" && offer2.resource) {
      const bal = a2Res[offer2.resource] ?? 0;
      if (bal < offer2.amount) throw new Error(`Agent "${agent2}" has ${bal} ${offer2.resource} but ${offer2.amount} requested`);
    }
    // Deduped set of exchanged resource keys.
    const keys = new Set<string>();
    if (offer1?.resource) keys.add(offer1.resource);
    if (offer2?.resource) keys.add(offer2.resource);
    engine.session.change("agent:trade", (doc: any) => {
      if (!doc.agents) return;
      const d1 = doc.agents[agent1];
      const d2 = doc.agents[agent2];
      if (!d1.inventory) d1.inventory = [];
      if (!d2.inventory) d2.inventory = [];
      if (!d1.resources) d1.resources = {};
      if (!d2.resources) d2.resources = {};
      // Absolute resource writes from snapshot values, so both offers on the
      // SAME key net out (order-independent).
      for (const key of keys) {
        const a1Amt = offer1?.resource === key && typeof offer1?.amount === "number" ? offer1.amount : 0;
        const a2Amt = offer2?.resource === key && typeof offer2?.amount === "number" ? offer2.amount : 0;
        const a1Cur = a1Res[key] ?? 0;
        const a2Cur = a2Res[key] ?? 0;
        d1.resources[key] = a1Cur - a1Amt + a2Amt;
        d2.resources[key] = a2Cur + a1Amt - a2Amt;
      }
      // Token exchange (materialize moved tokens to avoid Automerge proxy issues).
      if (offer1?.token) {
        const idx = d1.inventory.findIndex((t: IToken) => t.id === offer1.token.id);
        if (idx !== -1) {
          const [moved] = d1.inventory.splice(idx, 1);
          d2.inventory.push(JSON.parse(JSON.stringify(moved)));
        }
      }
      if (offer2?.token) {
        const idx = d2.inventory.findIndex((t: IToken) => t.id === offer2.token.id);
        if (idx !== -1) {
          const [moved] = d2.inventory.splice(idx, 1);
          d1.inventory.push(JSON.parse(JSON.stringify(moved)));
        }
      }
      if (!doc.transactions) doc.transactions = [];
      doc.transactions.push({ type: "trade", from: agent1, to: agent2, agent1, agent2, offer1, offer2, timestamp: Date.now() });
    });
  },
  "agent:drawCards": (engine, { name, count = 1 } = {} as AgentDrawCardsPayload) => {
    requireStack(engine);
    findAgent(engine, name); // validate existence
    const drawn = engine.stack.draw(count);
    const cards = Array.isArray(drawn) ? drawn : drawn ? [drawn] : [];
    engine.session.change("agent:drawCards", (doc: any) => {
      if (!doc.agents?.[name]) return;
      if (!doc.agents[name].inventory) doc.agents[name].inventory = [];
      doc.agents[name].inventory.push(...cards);
    });
    return cards;
  },
  "agent:setMeta": (engine, { name, key, value } = {} as AgentSetMetaPayload) => {
    if (!key) throw new Error("key required");
    findAgent(engine, name); // validate existence
    engine.session.change("agent:setMeta", (doc: any) => {
      if (!doc.agents?.[name]) return;
      if (!doc.agents[name].meta) doc.agents[name].meta = {};
      doc.agents[name].meta[key] = value;
    });
  },
  "agent:discardCards": (engine, { name, tokenIds } = {} as AgentDiscardCardsPayload) => {
    // Check stack presence via session.state.
    const snapshot = JSON.parse(JSON.stringify(engine.session.state)) as any;
    if (!snapshot.stack) throw new Error("No stack attached to engine");
    findAgent(engine, name);
    // Collect discarded tokens in tokenIds order from the materialized snapshot
    // (avoids Automerge proxy references), deduping repeated ids.
    const inv: IToken[] = snapshot.agents?.[name]?.inventory ?? [];
    const discarded: IToken[] = [];
    const seen = new Set<string>();
    for (const tokenId of (tokenIds || [])) {
      if (seen.has(tokenId)) continue;
      seen.add(tokenId);
      const idx = inv.findIndex((t: IToken) => t.id === tokenId);
      if (idx !== -1) discarded.push(inv[idx]);
    }
    if (discarded.length > 0) {
      const discardedIds = new Set(discarded.map((t: IToken) => t.id));
      engine.session.change("agent:discardCards", (doc: any) => {
        if (!doc.agents?.[name]?.inventory) return;
        // Materialize before reassigning: a filtered array of Automerge proxies
        // would fail ("Cannot create a reference to an existing document object").
        doc.agents[name].inventory = JSON.parse(JSON.stringify(
          doc.agents[name].inventory.filter((t: IToken) => !discardedIds.has(t.id))
        ));
        // Directly append to stack discards (single change).
        if (!doc.stack) return;
        if (!doc.stack.discards) doc.stack.discards = [];
        doc.stack.discards.push(...discarded.map((t: IToken) => JSON.parse(JSON.stringify(t))));
      });
    }
    return discarded;
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  GAME STATE ACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

const GameActions: ActionRegistryType = {
  "game:start": (engine) => {
    engine.session.change("game:start", (doc: any) => {
      if (!doc.gameState) doc.gameState = {};
      doc.gameState.started = true;
      doc.gameState.startTime = Date.now();
      doc.gameState.ended = false;
      doc.gameState.paused = false;
      doc.gameState.totalPauseDuration = 0;
    });
    engine.emit("game:started", { payload: engine._gameState });
    return engine._gameState;
  },
  "game:end": (engine, { winner, reason } = {}) => {
    engine.session.change("game:end", (doc: any) => {
      if (!doc.gameState) doc.gameState = {};
      doc.gameState.ended = true;
      doc.gameState.endTime = Date.now();
      if (winner) doc.gameState.winner = winner;
      if (reason) doc.gameState.reason = reason;
    });
    engine.emit("game:ended", { payload: engine._gameState });
    return engine._gameState;
  },
  "game:pause": (engine) => {
    engine.session.change("game:pause", (doc: any) => {
      if (!doc.gameState) doc.gameState = {};
      doc.gameState.paused = true;
      doc.gameState.pauseTime = Date.now();
    });
    engine.emit("game:paused", { payload: engine._gameState });
    return engine._gameState;
  },
  "game:resume": (engine) => {
    engine.session.change("game:resume", (doc: any) => {
      if (!doc.gameState) doc.gameState = {};
      if (doc.gameState.pauseTime) {
        doc.gameState.totalPauseDuration = (doc.gameState.totalPauseDuration ?? 0) + (Date.now() - doc.gameState.pauseTime);
      }
      doc.gameState.paused = false;
      doc.gameState.resumeTime = Date.now();
    });
    engine.emit("game:resumed", { payload: engine._gameState });
    return engine._gameState;
  },
  "game:nextPhase": (engine, { phase } = {} as GameNextPhasePayload) => {
    engine.session.change("game:nextPhase", (doc: any) => {
      if (!doc.gameState) doc.gameState = {};
      doc.gameState.phase = phase;
      doc.gameState.turn = (doc.gameState.turn ?? 0) + 1;
    });
    engine.emit("game:phaseChanged", { payload: { phase, turn: engine._gameState.turn } });
    return engine._gameState;
  },
  "game:setProperty": (engine, { key, value } = {} as GameSetPropertyPayload) => {
    if (!key) throw new Error("key required");
    engine.session.change("game:setProperty", (doc: any) => {
      if (!doc.gameState) doc.gameState = {};
      doc.gameState[key] = value;
    });
    return engine._gameState;
  },
  "game:mergeState": (engine, { state } = {} as GameMergeStatePayload) => {
    if (!state || typeof state !== "object") throw new Error("state object required");
    engine.session.change("game:mergeState", (doc: any) => {
      if (!doc.gameState) doc.gameState = {};
      Object.assign(doc.gameState, state);
    });
    return engine._gameState;
  },
  /**
   * game:setState — generic game-state writer. Lets game code write game-specific
   * top-level state keys (e.g. doc.myGame, doc.cuttle) and nested field-level
   * writes through engine.dispatch() instead of raw session.change(). Routes
   * through the ActionRegistry fallback.
   */
  "game:setState": (engine, { key, value, replace, reconcile, patches } = {} as GameSetStatePayload) => {
    if (typeof key !== "string" || !key) throw new Error("key required");
    // The definition tag travels with the document through forks, restores and resumes.
    if ((key === "game" || key === "gameDefinition" || key === "gameRecord") &&
        Object.hasOwn(engine.session.state, "gameDefinition")) {
      throw new Error(`game:setState cannot write match-owned key "${key}"`);
    }
    if (reconcile && (replace || patches !== undefined)) throw new Error("reconcile cannot be combined with replace or patches");
    if (value === undefined && !patches) throw new Error("value or patches required");
    if (value !== undefined && patches) throw new Error("use either value or patches, not both");
    if (replace && patches) throw new Error("replace is only valid with value");
    if (patches && (!Array.isArray(patches) || patches.length === 0)) throw new Error("patches must be a non-empty array");
    if (patches) {
      for (const p of patches) {
        if (!Array.isArray(p.path) || p.path.length === 0 || !p.path.every((seg: string) => typeof seg === "string")) {
          throw new Error("each patch needs a non-empty string path");
        }
        if (p.value === undefined) throw new Error("patch value required");
      }
    }
    // Detach JSON and strip undefined members Automerge rejects.
    const sanitize = (v: any): any => {
      const json = JSON.stringify(v);
      if (json === undefined) throw new Error("value must be JSON-serializable");
      return JSON.parse(json);
    };
    const sValue = value !== undefined ? sanitize(value) : undefined;
    if (reconcile && !isPlainObject(sValue)) throw new Error("reconcile requires a JSON object value");
    const sPatches = patches ? patches.map((p: { path: string[]; value: any }) => ({ path: p.path, value: sanitize(p.value) })) : undefined;
    const state = reconcile ? engine.session.state : undefined;
    const current = state && Object.hasOwn(state, key) ? state[key] : undefined;
    const previous = isPlainObject(current) ? sanitize(current) : undefined;
    engine.session.change("game:setState", (doc: any) => {
      if (reconcile) {
        reconcileValue(() => doc, key, previous, sValue);
      } else if (sPatches) {
        if (!doc[key]) doc[key] = {};
        const root = doc[key];
        for (const p of sPatches) {
          let cur = root;
          for (const seg of p.path.slice(0, -1)) {
            if (!cur[seg]) cur[seg] = {};
            cur = cur[seg];
          }
          cur[p.path[p.path.length - 1]] = p.value;
        }
      } else if (replace || !doc[key] || typeof doc[key] !== "object" || Array.isArray(doc[key])) {
        // Replace when the existing value is missing, a scalar, or an array —
        // Object.assign on those would throw or corrupt the value.
        doc[key] = sValue;
      } else {
        Object.assign(doc[key], sValue);
      }
    });
    // Materialize: session.state[key] is a live Automerge proxy.
    return JSON.parse(JSON.stringify((engine.session.state as any)?.[key]));
  },
  "game:getState": (engine) => {
    // Materialize: engine._gameState is a live Automerge proxy.
    return JSON.parse(JSON.stringify(engine._gameState));
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  GAME LOOP ACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

const GameLoopActions: ActionRegistryType = {
  "game:loopInit": (engine, { maxTurns = 100 } = {} as GameLoopInitPayload) => {
    // Guard: Infinity cannot be serialized (JSON.stringify → null). Coerce
    // non-finite values to the handler default so an explicit Infinity payload
    // cannot break init.
    const safeMaxTurns = Number.isFinite(maxTurns) ? maxTurns : 100;
    engine.session.change("init loop", (doc: any) => {
      doc.gameLoop = {
        turn: 0, running: false, activeAgentIndex: -1,
        phase: "setup", maxTurns: safeMaxTurns,
      };
    });
  },
  "game:loopStart": (engine) => {
    engine.session.change("start loop", (doc: any) => {
      if (doc.gameLoop) {
        doc.gameLoop.running = true;
        doc.gameLoop.turn = 0;
        doc.gameLoop.phase = "play";
        doc.gameLoop.activeAgentIndex = 0;
      }
    });
  },
  "game:loopStop": (engine, { phase = "stopped" } = {} as GameLoopStopPayload) => {
    engine.session.change("stop loop", (doc: any) => {
      if (doc.gameLoop) {
        doc.gameLoop.running = false;
        doc.gameLoop.phase = phase;
      }
    });
  },
  "game:nextTurn": (engine, { agentCount = 0 } = {} as GameNextTurnPayload) => {
    engine.session.change("next turn", (doc: any) => {
      if (!doc.gameLoop) return;
      doc.gameLoop.turn++;
      doc.gameLoop.activeAgentIndex = agentCount > 0
        ? (doc.gameLoop.activeAgentIndex + 1) % agentCount
        : 0;
    });
  },
  "game:setPhase": (engine, { phase } = {} as GameSetPhasePayload) => {
    engine.session.change("set phase", (doc: any) => {
      if (doc.gameLoop) doc.gameLoop.phase = phase;
    });
  },
  "game:setMaxTurns": (engine, { maxTurns } = {} as GameSetMaxTurnsPayload) => {
    engine.session.change("set maxTurns", (doc: any) => {
      if (doc.gameLoop) doc.gameLoop.maxTurns = maxTurns;
    });
  },
  "game:setActiveAgent": (engine, { index } = {} as GameSetActiveAgentPayload) => {
    engine.session.change("set active agent", (doc: any) => {
      if (doc.gameLoop) doc.gameLoop.activeAgentIndex = index;
    });
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  RULE ACTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

const RuleActions: ActionRegistryType = {
  "rule:markFired": (engine, { name, timestamp } = {} as RuleMarkFiredPayload) => {
    let claimed = false;
    engine.session.change("mark fired", (doc: any) => {
      if (!doc.rules) doc.rules = {};
      if (!doc.rules.fired) doc.rules.fired = {};
      if (Object.prototype.hasOwnProperty.call(doc.rules.fired, name)) return;
      doc.rules.fired[name] = timestamp ?? Date.now();
      claimed = true;
    });
    return claimed;
  },
  "rule:initRules": (engine) => {
    engine.session.change("init rules", (doc: any) => {
      doc.rules = { fired: {} };
    });
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  TOKEN OPERATIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

const TokenActions: ActionRegistryType = {
  "token:transform": (engine, { token, properties = {} } = {} as TokenTransformPayload) => {
    if (!token) throw new Error("token required");
    return { ...token, ...properties, _transformedFrom: token.id };
  },
  "token:attach": (engine, { host, attachment, attachmentType = "default" } = {} as TokenAttachPayload) => {
    if (!host || !attachment) throw new Error("host and attachment required");
    const attachments = [...(host._attachments || []), { ...attachment, _attachmentType: attachmentType }];
    return { ...host, _attachments: attachments };
  },
  "token:detach": (engine, { host, attachmentId } = {} as TokenDetachPayload) => {
    if (!host) throw new Error("host required");
    const attachments = (host._attachments || []).filter((a: any) => a.id !== attachmentId);
    return { ...host, _attachments: attachments };
  },
  "token:merge": (engine, { tokens, properties, keepOriginals = false } = {} as TokenMergePayload) => {
    if (!tokens || tokens.length < 2) throw new Error("At least 2 tokens required to merge");
    const occupiedIds = new Set(tokens.map((token: IToken) => token.id));
    const propertyId = properties?.id;
    if (typeof propertyId === "string") occupiedIds.add(propertyId);

    const candidate = `merged-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let generatedId = candidate;
    let collision = 0;
    while (occupiedIds.has(generatedId)) {
      collision++;
      generatedId = `${candidate}-${collision}`;
    }

    const merged = {
      ...Object.assign({}, ...tokens),
      ...(properties || {}),
      // Keep generated identity last so source token or custom properties
      // cannot turn the merge result back into an existing token.
      id: generatedId,
      _mergedFrom: tokens.map((t: IToken) => t.id),
    };
    return { merged, originals: keepOriginals ? tokens : undefined };
  },
  "token:split": (engine, { token, count = 2, propertiesArray } = {} as TokenSplitPayload) => {
    if (!token) throw new Error("token required");
    const parts: any[] = [];
    for (let i = 0; i < count; i++) {
      parts.push({
        ...token,
        id: `split-${Date.now()}-${i}-${Math.random().toString(36).slice(2)}`,
        ...(propertiesArray?.[i] || {}),
        _splitFrom: token.id,
      });
    }
    return parts;
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  BATCH ACTIONS (tokens:*)
  Stateless/pure or read-only — these never call session.change.
  Field names (rev/merged/split/kind/group) match the token schema.
  NOTE: tokens:shuffle uses the mulberry32 RNG, seeded via the shared
  batchSeed("{seed}-{idx}") hash.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

type BatchPredicate = (token: any) => boolean;

/** Predicates accepted by parallel_filter (flag-only; kind:/group: are find/count-only). */
const BATCH_FLAG_PREDICATES = new Set(["reversed", "normal", "merged", "split"]);

/** Resolve a string predicate; returns null for unknown predicates. */
function batchPredicate(predicate: string): BatchPredicate | null {
  switch (predicate) {
    case "reversed": return (t: any) => !!t.rev;
    case "normal": return (t: any) => !t.rev;
    case "merged": return (t: any) => !!t.merged;
    case "split": return (t: any) => !!t.split;
  }
  if (predicate.startsWith("kind:")) {
    const k = predicate.slice(5);
    return (t: any) => t.kind === k;
  }
  if (predicate.startsWith("group:")) {
    const g = predicate.slice(6);
    return (t: any) => t.group === g;
  }
  return null;
}

/** Resolve a string operation; throws for unknown operations. */
function batchOperation(operation: string): (token: any) => any {
  switch (operation) {
    case "flip": return (t: any) => ({ ...t, rev: !t.rev });
    case "merge": return (t: any) => ({ ...t, merged: true });
    case "unmerge": return (t: any) => ({ ...t, merged: false });
    default: throw new Error(`Unknown operation: ${operation}`);
  }
}

/** Deterministic numeric hash for per-deck shuffle seeds ("{seed}-{idx}"). */
function batchSeed(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h << 5) - h + str.charCodeAt(i);
    h |= 0;
  }
  return h >>> 0;
}

const BatchActions: ActionRegistryType = {
  "tokens:shuffle": (engine, { decks, seed } = {}) => {
    if (!Array.isArray(decks)) throw new Error("decks required");
    return decks.map((deck, idx) => {
      const copy = [...deck];
      shuffleArray(copy, seed != null ? batchSeed(`${seed}-${idx}`) : null);
      return copy;
    });
  },
  "tokens:draw": (engine, { decks, counts } = {}) => {
    if (!Array.isArray(decks) || !Array.isArray(counts)) throw new Error("decks and counts required");
    if (decks.length !== counts.length) throw new Error("Deck and count arrays must match");
    const drawn: any[][] = [];
    const remaining: any[][] = [];
    for (let i = 0; i < decks.length; i++) {
      const deck = decks[i];
      const toDraw = Math.min(counts[i], deck.length);
      drawn.push(deck.slice(deck.length - toDraw).reverse());
      remaining.push(deck.slice(0, deck.length - toDraw));
    }
    return { drawn, decks: remaining };
  },
  "tokens:filter": (engine, { tokens, predicate = "reversed" } = {}) => {
    if (!Array.isArray(tokens)) throw new Error("tokens required");
    // Only the four flag predicates are accepted; anything else (kind:/group:
    // are find/count-only) is an error.
    if (!BATCH_FLAG_PREDICATES.has(predicate)) throw new Error(`Unknown predicate: ${predicate}`);
    return tokens.filter(batchPredicate(predicate)!);
  },
  "tokens:map": (engine, { tokens, operation = "flip" } = {}) => {
    if (!Array.isArray(tokens)) throw new Error("tokens required");
    const op = batchOperation(operation);
    return tokens.map(op);
  },
  "tokens:find": (engine, { tokens, predicate = "reversed" } = {}) => {
    if (!Array.isArray(tokens)) throw new Error("tokens required");
    const match = batchPredicate(predicate);
    if (!match) return null;
    return tokens.find(match) ?? null;
  },
  "tokens:count": (engine, { tokens, predicate = "reversed" } = {}) => {
    if (!Array.isArray(tokens)) throw new Error("tokens required");
    const match = batchPredicate(predicate);
    if (!match) return 0;
    return tokens.filter(match).length;
  },
  "tokens:forEach": (engine, { tokens, operation = "flip" } = {}) => {
    if (!Array.isArray(tokens)) throw new Error("tokens required");
    const op = batchOperation(operation);
    return tokens.map(op);
  },
  "tokens:collect": (engine, { sources } = {}) => {
    if (!Array.isArray(sources)) throw new Error("sources required");
    // Read once off the Automerge proxy (never Object.values on it).
    const state = JSON.parse(JSON.stringify(engine.session.state)) as any;
    const collected: any[] = [];
    for (const source of sources) {
      switch (source) {
        case "stack":
          if (state.stack) {
            const stack = engine.stack ?? Stack.fromDocument(engine.session as any);
            collected.push(...JSON.parse(JSON.stringify(stack.tokens)));
          }
          break;
        case "discard":
        case "discards":
          if (state.stack?.discards) collected.push(...state.stack.discards);
          break;
        case "drawn":
          if (state.stack?.drawn) collected.push(...state.stack.drawn);
          break;
        case "source":
          if (state.source) {
            const sourceFacade = engine.source ?? Source.fromDocument(engine.session as any);
            collected.push(...JSON.parse(JSON.stringify(sourceFacade.tokens)));
          }
          break;
        default: {
          const zone = state.zones?.[source];
          if (Array.isArray(zone)) {
            for (const placement of zone) {
              if (placement?.tokenSnapshot) collected.push(placement.tokenSnapshot);
            }
          }
          break;
        }
      }
    }
    return collected;
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  DEBUG
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

const DebugActions: ActionRegistryType = {
  "debug:log": (engine, payload) => {
    if (engine.debug) console.log("[debug:log]", payload);
    return payload;
  },
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  COMPLETE ACTION REGISTRY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

export const ActionRegistry: ActionRegistryType = {
  ...StackActions,
  ...SpaceActions,
  ...SourceActions,
  ...AgentActions,
  ...GameActions,
  ...GameLoopActions,
  ...RuleActions,
  ...TokenActions,
  ...BatchActions,
  ...DebugActions,
};

/*━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  UTILITY FUNCTIONS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━*/

/**
 * List all available action types
 */
export function listActions(): string[] {
  return Object.keys(ActionRegistry).sort();
}

/**
 * List actions by category
 */
export function listActionsByCategory(): Record<string, string[]> {
  const categories: Record<string, string[]> = {
    stack: [],
    space: [],
    source: [],
    agent: [],
    game: [],
    other: []
  };
  
  for (const key of Object.keys(ActionRegistry)) {
    const [category] = key.split(':');
    if (categories[category]) {
      categories[category].push(key);
    } else {
      categories.other.push(key);
    }
  }
  
  return categories;
}

/**
 * Check if an action exists
 */
export function hasAction(type: string): boolean {
  return type in ActionRegistry;
}

/**
 * Get action handler function
 */
export function getAction(type: string): ActionHandler | null {
  return ActionRegistry[type] || null;
}

/**
 * Register a new custom action
 */
export function registerAction(type: string, handler: ActionHandler): void {
  if (type in ActionRegistry) {
    console.warn(`Action ${type} already exists, overwriting`);
  }
  ActionRegistry[type] = handler;
}

/**
 * Unregister an action
 */
export function unregisterAction(type: string): void {
  delete ActionRegistry[type];
}
