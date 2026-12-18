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
 * engine/Engine.ts
 */
import { Emitter } from "../core/events.js";
import { Stack } from "../core/Stack.js";
import { Space } from "../core/Space.js";
import { Source } from "../core/Source.js";
import { Action } from "./Action.js";
import { ActionExecutionContext, ActionRegistry, type ActionHandler } from "./actions.js";
import { MoveRejection, snapshot, type DeepReadonly } from "./gameData.js";
import { IActionPayload } from "../core/types.js";
import { Chronicle } from "../core/Chronicle.js";
import type { IChronicle } from '../core/IChronicle.js';
import { GameLoop } from "./GameLoop.js";
import { RuleEngine } from "./RuleEngine.js";
import { IEngineAgent, IGameState, ITransaction, IEngineSnapshot, IEngineState } from "./types.js";
import type { ConsensusCore } from "../core/ConsensusCore.js";
import type { MessageCodec, CodecConfig } from "../network/MessageCodec.js";
import type { ReconnectConfig } from "../network/PeerConnection.js";
import { HistoryManager } from "./HistoryManager.js";
import { EpisodeSession } from "./EpisodeSession.js";
import type { CheckpointCandidate } from "./HistoryManager.js";
import { NetworkManager } from "./NetworkManager.js";
import type { EngineNetworkConnection } from "./NetworkManager.js";
import {
  CheckpointAttesterNotConfiguredError,
  InvalidCheckpointAttestationRequestError,
} from "./CheckpointAttester.js";
import type {
  CheckpointAttestationRequest,
  CheckpointAttestationResult,
  CheckpointAttester,
  CheckpointKind,
} from "./CheckpointAttester.js";
import {
  assertSourceOrdering,
  assertSpaceOrdering,
  assertStackOrdering,
  canonicalContentFingerprint,
  deterministicLegacyId,
  ORDERING_VERSION,
  OrderingCorruptionError,
} from "../core/order.js";

/**
 * Minimal profiler contract consumed by the Engine.
 *
 * The Engine depends only on this structural interface so it never needs to
 * import from `benchmark/` (dev tooling). Consumers may pass the real
 * `ActionProfiler` (or `globalProfiler`) as the `profiler` option — it is
 * structurally compatible. When no profiler is provided, dispatch runs with
 * zero profiling overhead (no closure allocation on the hot path).
 */
export interface IActionProfiler {
  record<T>(type: string, fn: () => T): T;
  recordAsync<T>(type: string, fn: () => Promise<T>): Promise<T>;
}

export interface EngineNetworkOptions {
  codec?: MessageCodec | Partial<CodecConfig>;
  reconnect?: Partial<ReconnectConfig> | false;
  messageBufferSize?: number;
  getAdmissionCredential?: () => Promise<unknown>;
}

export interface EngineOptions {
  /** Canonical CRDT session for every supplied and constructed component. */
  session?: IChronicle;
  stack?: Stack | null;
  space?: Space | null;
  source?: Source | null;
  /** Instance-scoped handlers take precedence over the shared action registry. */
  localActions?: Readonly<Record<string, ActionHandler>>;
  autoConnect?: string;
  useWebRTC?: boolean;
  networkOptions?: EngineNetworkOptions;
  /**
   * Optional action profiler. When omitted, dispatch runs with zero profiling
   * overhead. Pass `globalProfiler` (from `benchmark/ActionProfiler.js`) or any
   * structurally compatible profiler to collect per-action timing.
   */
  profiler?: IActionProfiler | null;
  checkpointAttester?: CheckpointAttester;
}

export interface LegacySourceBinding {
  stackId: string;
  stack: Stack;
}

export interface LegacyContainerMigrationOptions {
  sourceBindings?: readonly LegacySourceBinding[];
}

export type DispatchErrorCode =
  | "UNKNOWN_ACTION"
  | "ACTION_HANDLER_ERROR";

export interface DispatchSuccess<T = unknown> {
  ok: true;
  result: T;
}

export interface DispatchFailure {
  ok: false;
  error: {
    code: DispatchErrorCode;
    message: string;
    stateMayHaveChanged: boolean;
  };
}

export type DispatchOutcome<T = unknown> = DispatchSuccess<T> | DispatchFailure;

export class DispatchError extends Error {
  readonly code: DispatchErrorCode;
  readonly actionId: string;
  stateMayHaveChanged: boolean;

  constructor(
    code: DispatchErrorCode,
    message: string,
    actionId: string,
    cause?: unknown,
    stateMayHaveChanged = false,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "DispatchError";
    this.code = code;
    this.actionId = actionId;
    this.stateMayHaveChanged = stateMayHaveChanged;
  }
}

type AnyRecord = Record<string, any>;

interface StackMigrationPlan {
  entries: any[];
  ranks: Record<string, number>;
}

interface SpaceMigrationPlan {
  zones: Record<string, any[]>;
  ranks: Record<string, Record<string, number>>;
}

interface SourceMigrationPlan {
  stackIds: string[];
  entries: any[];
  ranks: Record<string, number>;
  bindings: LegacySourceBinding[];
}

interface ContainerMigrationPlan {
  stack?: StackMigrationPlan;
  space?: SpaceMigrationPlan;
  source?: SourceMigrationPlan;
}

function materialize<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function resolveCanonicalSession(
  explicitSession: IChronicle | undefined,
  stack: Stack | null,
  space: Space | null,
  source: Source | null,
): IChronicle {
  // Preserve the documented precedence: explicit session, then the first
  // supplied component in Stack/Space/Source order, then a fresh Chronicle.
  const canonical = explicitSession ?? stack?.session ?? space?.session ?? source?.session ?? new Chronicle();
  const supplied = [stack, space, source].filter((component): component is Stack | Space | Source => component !== null);
  for (const component of supplied) {
    if (component.session !== canonical) {
      throw new Error("Engine components must share the exact same session.");
    }
  }
  return canonical;
}

function isLegacyOrderingVersion(value: unknown): boolean {
  return value === undefined || value === null;
}

function assertMigrationVersion(value: unknown, container: string): void {
  if (isLegacyOrderingVersion(value)) return;
  if (value !== ORDERING_VERSION) {
    throw new OrderingCorruptionError(`${container} ordering version must be ${ORDERING_VERSION}.`);
  }
}

function planLegacyStack(raw: AnyRecord): StackMigrationPlan {
  if (!Array.isArray(raw.stack)) {
    throw new OrderingCorruptionError("Legacy Stack membership is not a list.");
  }

  const occurrences = new Map<string, number>();
  const ids = new Set<string>();
  const entries = materialize(raw.stack) as any[];
  const ranks: Record<string, number> = {};
  for (let index = 0; index < entries.length; index++) {
    const fingerprint = canonicalContentFingerprint(entries[index]);
    const occurrence = occurrences.get(fingerprint) ?? 0;
    occurrences.set(fingerprint, occurrence + 1);
    const entryId = deterministicLegacyId("stack-entry", fingerprint, occurrence);
    if (ids.has(entryId)) {
      throw new OrderingCorruptionError("Legacy Stack identity collision.");
    }
    ids.add(entryId);
    entries[index]._entryId = entryId;
    ranks[entryId] = index;
  }
  return { entries, ranks };
}

function planLegacySpace(raw: AnyRecord): SpaceMigrationPlan {
  if (!raw.zones || typeof raw.zones !== "object") {
    throw new OrderingCorruptionError("Legacy Space zones are missing.");
  }

  const zones: Record<string, any[]> = {};
  const ranks: Record<string, Record<string, number>> = {};
  for (const zoneName of Object.keys(raw.zones)) {
    const zoneValue = raw.zones[zoneName];
    if (zoneName.startsWith("_lock:")) {
      zones[zoneName] = zoneValue;
      continue;
    }
    if (!Array.isArray(zoneValue)) {
      throw new OrderingCorruptionError(`Legacy Space zone ${zoneName} is not a list.`);
    }
    const entries = materialize(zoneValue) as any[];
    const occurrences = new Map<string, number>();
    const seen = new Set<string>();
    const zoneRanks: Record<string, number> = {};
    for (let index = 0; index < entries.length; index++) {
      const originalId = typeof entries[index].id === "string" ? entries[index].id : "";
      const fingerprintValue = { ...entries[index] };
      delete fingerprintValue.id;
      const fingerprint = canonicalContentFingerprint(fingerprintValue);
      const occurrence = occurrences.get(fingerprint) ?? 0;
      occurrences.set(fingerprint, occurrence + 1);
      const placementId = originalId && !seen.has(originalId)
        ? originalId
        : deterministicLegacyId(`space-${zoneName}`, fingerprint, occurrence);
      if (seen.has(placementId)) {
        throw new OrderingCorruptionError(`Legacy Space identity collision in zone ${zoneName}.`);
      }
      seen.add(placementId);
      entries[index].id = placementId;
      zoneRanks[placementId] = index;
    }
    zones[zoneName] = entries;
    ranks[zoneName] = zoneRanks;
  }
  return { zones, ranks };
}

function validateBindings(
  source: AnyRecord,
  bindings: readonly LegacySourceBinding[] | undefined,
): LegacySourceBinding[] {
  if (!bindings) {
    throw new OrderingCorruptionError("Legacy Source migration requires complete sourceBindings.");
  }
  if (!Array.isArray(source.stackIds) || bindings.length !== source.stackIds.length) {
    throw new OrderingCorruptionError("Legacy Source bindings do not match persisted stack IDs.");
  }

  const persisted = new Set<string>();
  for (const stackId of source.stackIds) {
    if (typeof stackId !== "string" || stackId.length === 0 || persisted.has(stackId)) {
      throw new OrderingCorruptionError("Legacy Source stack IDs are missing or colliding.");
    }
    persisted.add(stackId);
  }
  const seenStackIds = new Set<string>();
  const seenStacks = new Set<Stack>();
  for (const binding of bindings) {
    if (!binding || typeof binding.stackId !== "string" || !persisted.has(binding.stackId) ||
        seenStackIds.has(binding.stackId) || !binding.stack) {
      throw new OrderingCorruptionError("Legacy Source contains an invalid or incomplete stack binding.");
    }
    if (seenStacks.has(binding.stack)) {
      throw new OrderingCorruptionError("Legacy Source stack bindings contain a duplicate Stack facade.");
    }
    seenStackIds.add(binding.stackId);
    seenStacks.add(binding.stack);
  }
  if (seenStackIds.size !== persisted.size) {
    throw new OrderingCorruptionError("Legacy Source bindings do not cover every persisted stack ID.");
  }
  const byId = new Map(bindings.map(binding => [binding.stackId, binding]));
  return source.stackIds.map(stackId => byId.get(stackId)!);
}

function planLegacySource(
  raw: AnyRecord,
  bindings: readonly LegacySourceBinding[] | undefined,
): SourceMigrationPlan {
  if (!Array.isArray(raw.tokens)) {
    throw new OrderingCorruptionError("Legacy Source tokens are not a list.");
  }
  const orderedBindings = validateBindings(raw, bindings);
  const candidates = new Map<string, Array<{ stackId: string }>>();

  for (const binding of orderedBindings) {
    const stackState = binding.stack.session.state.stack as any;
    if (!stackState || !Array.isArray(stackState.stack)) {
      throw new OrderingCorruptionError(`Legacy Source binding ${binding.stackId} has no Stack membership.`);
    }
    assertMigrationVersion(stackState.orderingVersion, "Bound Stack");
    if (stackState.orderingVersion === ORDERING_VERSION) assertStackOrdering(stackState);
    for (const token of materialize(stackState.stack) as any[]) {
      const fingerprint = canonicalContentFingerprint(token);
      const list = candidates.get(fingerprint) ?? [];
      list.push({ stackId: binding.stackId });
      candidates.set(fingerprint, list);
    }
  }

  const sourceFingerprintCounts = new Map<string, number>();
  for (const token of materialize(raw.tokens) as any[]) {
    const fingerprint = canonicalContentFingerprint(token);
    sourceFingerprintCounts.set(fingerprint, (sourceFingerprintCounts.get(fingerprint) ?? 0) + 1);
  }
  // Candidate-only fingerprints are valid: those entries may have already
  // been drawn or burned from the legacy Source. Only active source entries
  // need a candidate, and active occurrences may never exceed candidates.
  for (const fingerprint of sourceFingerprintCounts.keys()) {
    const candidateCount = candidates.get(fingerprint)?.length ?? 0;
    const sourceCount = sourceFingerprintCounts.get(fingerprint) ?? 0;
    if (sourceCount > candidateCount) {
      throw new OrderingCorruptionError(
        `Legacy Source fingerprint ${fingerprint} has an inconsistent candidate count.`,
      );
    }
  }

  const sourceOccurrences = new Map<string, number>();
  const stackOccurrences = new Map<string, number>();
  const entries = materialize(raw.tokens) as any[];
  const ranks: Record<string, number> = {};
  const entryIds = new Set<string>();
  for (let index = 0; index < entries.length; index++) {
    const fingerprint = canonicalContentFingerprint(entries[index]);
    const occurrence = sourceOccurrences.get(fingerprint) ?? 0;
    sourceOccurrences.set(fingerprint, occurrence + 1);
    const candidate = candidates.get(fingerprint)?.[occurrence];
    if (!candidate) {
      throw new OrderingCorruptionError(
        `Legacy Source token ${fingerprint} is unmatched or has an inconsistent candidate count.`,
      );
    }
    const stackOccurrenceKey = `${candidate.stackId}\u0000${fingerprint}`;
    const stackOccurrence = stackOccurrences.get(stackOccurrenceKey) ?? 0;
    stackOccurrences.set(stackOccurrenceKey, stackOccurrence + 1);
    const entryId = deterministicLegacyId(`source-entry-${candidate.stackId}`, fingerprint, stackOccurrence);
    if (entryIds.has(entryId)) throw new OrderingCorruptionError("Legacy Source entry identity collision.");
    entryIds.add(entryId);
    entries[index]._entryId = entryId;
    entries[index]._sourceStackId = candidate.stackId;
    ranks[entryId] = index;
  }

  return {
    stackIds: materialize(raw.stackIds),
    entries,
    ranks,
    bindings: orderedBindings,
  };
}

function buildContainerMigrationPlan(
  state: AnyRecord,
  options: LegacyContainerMigrationOptions | undefined,
): ContainerMigrationPlan {
  const plan: ContainerMigrationPlan = {};
  if (state.stack) {
    assertMigrationVersion(state.stack.orderingVersion, "Stack");
    if (isLegacyOrderingVersion(state.stack.orderingVersion)) plan.stack = planLegacyStack(state.stack);
    else assertStackOrdering(state.stack);
  }
  if (!state.zones && state.zoneOrderingVersion === undefined) {
    plan.space = { zones: {}, ranks: {} };
  } else if (state.zones || state.zoneOrderingVersion !== undefined) {
    assertMigrationVersion(state.zoneOrderingVersion, "Space");
    if (isLegacyOrderingVersion(state.zoneOrderingVersion)) {
      plan.space = { zones: {}, ranks: {} };
      if (state.zones) plan.space = planLegacySpace(state);
    }
    else if (!state.zones && !state.zoneRanks && state.zoneOrderingVersion === ORDERING_VERSION) {
      plan.space = { zones: {}, ranks: {} };
    }
    else assertSpaceOrdering(state);
  }
  if (state.source) {
    assertMigrationVersion(state.source.orderingVersion, "Source");
    if (isLegacyOrderingVersion(state.source.orderingVersion)) {
      plan.source = planLegacySource(state.source, options?.sourceBindings);
    } else {
      assertSourceOrdering(state.source);
    }
  }
  return plan;
}

export class Engine extends Emitter {
  stack: Stack | null;
  space: Space;
  source: Source | null;

  session: IChronicle;
  loop: GameLoop;
  eventBus: Emitter;
  ruleEngine?: RuleEngine;
  _policies: Map<string, any>;
  debug: boolean;

  readonly historyManager: HistoryManager;
  readonly net: NetworkManager;

  private _useWebRTC: boolean;
  private _networkOptions: EngineNetworkOptions;
  private readonly _localActions: Readonly<Record<string, ActionHandler>>;
  private _profiler: IActionProfiler | null;
  private _checkpointAttester: CheckpointAttester | null;
  private _policyDepth = 0;
  private _postCommitReported = new WeakSet<object>();
  readonly #executions = new WeakMap<Action, "pending" | "running">();
  private _activePublicDispatches = 0;
  private _idleWaiters: Array<() => void> = [];
  private _closed = false;
  private _suppressStateRelay = false;
  private static readonly MAX_POLICY_DEPTH = 10;

  constructor({ session: explicitSession, stack = null, space = null, source = null, localActions, autoConnect, useWebRTC = false, networkOptions = {}, profiler = null, checkpointAttester }: EngineOptions = {}) {
    super();

    const canonicalSession = resolveCanonicalSession(explicitSession, stack, space, source);
    this.session = canonicalSession;

    // Emitter isolates listener failures. This hook turns a committed
    // engine:action listener failure into one post-commit engine:error event.
    this.on("error", (evt: any) => this._handleEmitterError(evt));

    this.space = space ?? new Space(this.session as Chronicle, "main-space");
    this.stack = stack;
    this.source = source;
    this.eventBus = new Emitter();
    this._useWebRTC = useWebRTC;
    this._networkOptions = networkOptions;
    this._localActions = Object.freeze({ ...localActions });
    this._profiler = profiler;
    this._checkpointAttester = checkpointAttester ?? null;
    this._policies = new Map();
    this.debug = false;

    this.historyManager = new HistoryManager(!(canonicalSession instanceof EpisodeSession));
    this.net = new NetworkManager();

    this.loop = new GameLoop(this);
    this.session.on("state:changed", (e: any) => {
      if (!this._suppressStateRelay) this.emit("state:updated", e);
    });

    if (autoConnect) {
      this.connect(autoConnect);
    }
  }

  // ── Public API compat getters ──────────────────────────────────────────────

  get history(): Action[] { return this.historyManager.history; }
  set history(v: Action[]) { this.historyManager.restoreHistory(v); }

  /** Includes the interval between a document write and recording its action. */
  get isDispatching(): boolean { return this._activePublicDispatches > 0; }

  get isIdle(): boolean { return !this.isDispatching && this.ruleEngine?.isIdle !== false; }

  get isClosed(): boolean { return this._closed; }

  get network(): EngineNetworkConnection | undefined { return this.net.network; }
  get sync(): ConsensusCore | undefined { return this.net.sync; }

  // ── State getters ──────────────────────────────────────────────────────────

  get _gameState(): IGameState {
    // Materialize: session.state.gameState is a live Automerge proxy.
    return JSON.parse(JSON.stringify((this.session.state as any).gameState ?? {}));
  }

  get _agents(): IEngineAgent[] {
    // Materialize: Object.values on the proxy leaks live proxies.
    return JSON.parse(JSON.stringify(Object.values((this.session.state as any).agents ?? {}))) as IEngineAgent[];
  }

  get _transactions(): ITransaction[] {
    return (this.session.state as any).transactions ?? [];
  }

  // ── RuleEngine ─────────────────────────────────────────────────────────────

  useRuleEngine(ruleEngine: RuleEngine): void {
    this.ruleEngine = ruleEngine;
  }

  // ── Network ────────────────────────────────────────────────────────────────

  connect(url: string): void {
    // A network/sync attachment can introduce state that is not represented
    // by the local action history. Old local-only checkpoints must not survive
    // that boundary, even if connection setup later fails.
    if (this.network === undefined && this.sync === undefined) {
      this.historyManager.invalidateCheckpoints();
    }
    const networkOptions = {
      useWebRTC: this._useWebRTC,
      codec: this._networkOptions.codec,
      reconnect: this._networkOptions.reconnect,
      messageBufferSize: this._networkOptions.messageBufferSize,
      getAdmissionCredential: this._networkOptions.getAdmissionCredential,
    } as Parameters<NetworkManager["connect"]>[3] & Pick<EngineNetworkOptions, "getAdmissionCredential">;
    this.net.connect(url, this.session, this, networkOptions);
  }

  disconnect(): void {
    this.net.disconnect();
  }

  /** Obtain a provider attestation for an already-created checkpoint artifact. */
  async attestCheckpoint(request: CheckpointAttestationRequest): Promise<CheckpointAttestationResult> {
    this._validateCheckpointAttestationRequest(request);
    const attester = this._checkpointAttester;
    if (!attester) throw new CheckpointAttesterNotConfiguredError();

    const metadata = Object.freeze({
      digest: request.digest,
      kind: request.kind,
      version: request.version,
    });
    try {
      const result = await attester.attest(metadata);
      this.emit("checkpoint:attested", { payload: metadata });
      return result;
    } catch (error) {
      // Provider errors may contain proof material or other sensitive details;
      // only the request metadata is exposed through the event.
      this.emit("checkpoint:attestationFailed", { payload: metadata });
      throw error;
    }
  }

  private _validateCheckpointAttestationRequest(request: CheckpointAttestationRequest): asserts request is CheckpointAttestationRequest {
    if (!request || typeof request !== "object") {
      throw new InvalidCheckpointAttestationRequestError("Checkpoint attestation request must be an object.");
    }
    if (typeof request.digest !== "string" || !/^[a-f0-9]{64}$/.test(request.digest)) {
      throw new InvalidCheckpointAttestationRequestError("Checkpoint attestation digest must be lowercase SHA-256 hex.");
    }
    if (!this._isCheckpointKind(request.kind)) {
      throw new InvalidCheckpointAttestationRequestError("Checkpoint attestation kind is invalid.");
    }
    if (typeof request.version !== "string" || request.version.trim().length === 0) {
      throw new InvalidCheckpointAttestationRequestError("Checkpoint attestation version must be nonempty.");
    }
  }

  private _isCheckpointKind(value: unknown): value is CheckpointKind {
    return value === "checkpoint" || value === "export" || value === "result" || value === "compaction";
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  /** Wait for public dispatches and any cascades on the attached RuleEngine. */
  async whenIdle(): Promise<void> {
    while (!this.isIdle) {
      if (this.isDispatching) {
        await new Promise<void>(resolve => this._idleWaiters.push(resolve));
      } else if (this.ruleEngine) {
        await this.ruleEngine.whenIdle();
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this._closed) return;
    this._closed = true;
    try {
      this.net.disconnect();
    } finally {
      this.disableAutoSave();
      this._policies.clear();
      this.historyManager.clear();
      this.emit('engine:shutdown');
    }
  }

  // ── Policies ───────────────────────────────────────────────────────────────

  registerPolicy(name: string, policy: any): this {
    this._policies.set(name, policy);
    this.emit("engine:policy", { payload: { name } });
    return this;
  }

  // ── Dispatch ───────────────────────────────────────────────────────────────

  async dispatch(type: string, payload: IActionPayload = {}, opts: any = {}): Promise<any> {
    const action = new Action(type, payload, opts);
    return this._dispatchAction(action);
  }

  async dispatchChecked(type: string, payload: IActionPayload = {}, opts: any = {}): Promise<DispatchOutcome> {
    const action = new Action(type, payload, opts);

    try {
      const result = await this._dispatchAction(action);
      return { ok: true, result };
    } catch (err) {
      const dispatchError = err instanceof DispatchError
        ? err
        : new DispatchError("ACTION_HANDLER_ERROR", this._errorMessage(err), action.id, err);
      return {
        ok: false,
        error: {
          code: dispatchError.code,
          message: dispatchError.message,
          stateMayHaveChanged: dispatchError.stateMayHaveChanged,
        },
      };
    }
  }

  private async _dispatchAction(action: Action): Promise<unknown> {
    if (this.debug) console.log("🧩 dispatch:", action.type, action.payload);

    const hasOtherPublicDispatch = this._activePublicDispatches > 0;
    this._activePublicDispatches++;
    const stateBefore = this.session.state;

    try {
      let checkpointCandidate: CheckpointCandidate | null = null;
      let result: unknown;
      try {
        if (this._closed) throw new Error("Engine is closed.");
        if (action.type === "game:play" && Object.hasOwn(this._localActions, action.type)) {
          // Reserve the entire public lifecycle, including publication to listeners.
          if (hasOtherPublicDispatch || this.ruleEngine?.isIdle === false) {
            throw new MoveRejection("BUSY", "A move, action or rule is already resolving.");
          }
          // History, observers and the handler must all see the same detached command.
          action.payload = snapshot(action.payload);
        }
        // Capture only at checkpoint intervals on an otherwise-idle local Engine.
        if (!hasOtherPublicDispatch && this.network === undefined && this.sync === undefined && this.historyManager.shouldCheckpoint()) {
          checkpointCandidate = this.historyManager.captureCheckpointCandidate(this.session.saveToBase64());
        }
        this.#executions.set(action, "pending");
        result = this.apply(action);
        // Synchronous handlers still publish before dispatch() returns.
        if (this._isPromiseLike(result)) result = await result;
      } catch (err) {
        this.#executions.delete(action);
        return this._handleDispatchFailure(action, err, stateBefore);
      }
      this.#executions.delete(action);
      return this._recordSuccessfulAction(action, checkpointCandidate, result);
    } finally {
      this._activePublicDispatches--;
      if (!this.isDispatching && this._idleWaiters.length) {
        for (const resolve of this._idleWaiters.splice(0)) resolve();
      }
    }
  }

  private _recordSuccessfulAction(action: Action, candidate: CheckpointCandidate | null, result: unknown): unknown {
    // If another public dispatch is still in flight, the candidate's snapshot
    // is no longer a safe checkpoint boundary even when history has not yet
    // recorded that overlapping action.
    this.historyManager.recordAction(
      action,
      this._activePublicDispatches === 1 ? candidate : null,
    );
    // Emitter isolates listener failures. Engine's error listener maps a
    // committed engine:action failure to post-commit engine:error reporting.
    this.emit("engine:action", { payload: action });

    for (const [, policy] of this._policies) {
      // Re-entry guard: a policy's effect may dispatch actions, which re-enter
      // this method and re-evaluate all policies. A policy that dispatches
      // whenever its condition holds would otherwise recurse synchronously
      // until stack overflow. Stop evaluating beyond the depth limit.
      if (this._policyDepth >= Engine.MAX_POLICY_DEPTH) {
        if (this.debug) {
          console.warn(`Engine: max policy depth (${Engine.MAX_POLICY_DEPTH}) reached; skipping policy evaluation`);
        }
        break;
      }
      this._policyDepth++;
      try {
        policy.evaluate(this);
      } catch (err) {
        this._reportPostCommitError(action, "policy", err, policy);
      } finally {
        this._policyDepth--;
      }
    }

    return result;
  }

  /** Subclass hook. Only dispatch can authorize one execution of this exact Action. */
  protected apply(action: Action): unknown {
    if (this.#executions.get(action) !== "pending") {
      throw new Error("Engine.apply requires an active dispatch. Use dispatch() or dispatchChecked().");
    }
    this.#executions.set(action, "running");
    return this._applyAction(action, this._createActionExecutionContext(action));
  }

  private _createActionExecutionContext(action: Action): ActionExecutionContext {
    let context!: ActionExecutionContext;
    context = Object.freeze({
      mutate: (type: string, payload: IActionPayload = {}) => {
        if (this._closed || this.#executions.get(action) !== "running") {
          throw new Error("Action mutations require an active dispatch.");
        }
        if (type === "game:play") throw new Error("game:play requires its own public dispatch.");
        return this._applyHandler(type, payload, context);
      },
    });
    return context;
  }

  private _resolveAction(type: string): ActionHandler | undefined {
    return Object.hasOwn(this._localActions, type) ? this._localActions[type] : ActionRegistry[type];
  }

  /** Invoke a registry handler without creating a nested public lifecycle. */
  private _applyHandler(type: string, payload: IActionPayload, context: ActionExecutionContext, fn = this._resolveAction(type)): unknown {
    if (!fn) throw new Error(`Unknown action: ${type}`);

    // Profile internal mutations as well as the outer action, while keeping
    // history/checkpoint/event/policy ownership with the outer dispatch.
    const profiler = this._profiler;
    return profiler
      ? profiler.record(type, () => fn(this, payload, context))
      : fn(this, payload, context);
  }

  private _applyAction(action: Action, context: ActionExecutionContext): unknown {
    const handler = this._resolveAction(action.type);
    if (!handler) {
      throw new DispatchError("UNKNOWN_ACTION", `Unknown action: ${action.type}`, action.id);
    }

    try {
      const result = this._applyHandler(action.type, action.payload, context, handler);
      if (this._isPromiseLike(result)) {
        return Promise.resolve(result).then(
          resolved => {
            action.result = resolved;
            return resolved;
          },
          err => {
            throw new DispatchError("ACTION_HANDLER_ERROR", this._errorMessage(err), action.id, err);
          },
        );
      }
      action.result = result;
      return result;
    } catch (err) {
      throw new DispatchError("ACTION_HANDLER_ERROR", this._errorMessage(err), action.id, err);
    }
  }

  private _isPromiseLike(value: unknown): value is PromiseLike<unknown> {
    return (
      (typeof value === "object" && value !== null) || typeof value === "function"
    ) && typeof (value as PromiseLike<unknown>).then === "function";
  }

  private _errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }

  private _handleDispatchFailure(action: Action, err: unknown, stateBefore: unknown): never {
    const stateMayHaveChanged = this.session.state !== stateBefore;
    const dispatchError = err instanceof DispatchError
      ? err
      : new DispatchError("ACTION_HANDLER_ERROR", this._errorMessage(err), action.id, err);
    dispatchError.stateMayHaveChanged = stateMayHaveChanged;

    if (stateMayHaveChanged) {
      // The failed handler may have committed a partial CRDT transaction. Do
      // not roll it back and do not discard successful history; only snapshots
      // that predate the unknown state must be invalidated.
      this.historyManager.invalidateCheckpoints();
    }

    const cause = err instanceof DispatchError ? ((err as any).cause ?? err) : err;
    this.emit("engine:error", {
      payload: {
        action,
        err: cause,
        ...(dispatchError.code === "UNKNOWN_ACTION" ? { msg: "Unknown action" } : {}),
        stateMayHaveChanged,
      },
    });
    this.emit("engine:dispatchFailed", {
      payload: { action, error: dispatchError, stateMayHaveChanged },
    });

    throw dispatchError;
  }

  private _handleEmitterError(evt: any): void {
    const details = evt?.payload;
    if (details?.source !== "engine:action") return;

    const actionEvent = details.event;
    const action = actionEvent?.payload?.payload ?? actionEvent?.payload;
    if (!(action instanceof Action) || this._postCommitReported.has(action)) return;

    this._postCommitReported.add(action);
    this._reportPostCommitError(action, "engine:action", details.error);
  }

  private _reportPostCommitError(action: Action, phase: string, err: unknown, policy?: unknown): void {
    try {
      this.emit("engine:error", {
        payload: { action, phase, err, ...(policy === undefined ? {} : { policy }), postCommit: true },
      });
    } catch (reportingError) {
      if (this.debug) {
        console.error(`[Engine] Post-commit ${phase} error:`, err, reportingError);
      }
    }
  }

  // ── Undo / Redo ────────────────────────────────────────────────────────────

  undo(): Action | null {
    this._assertTimelineChangeAllowed("undo");
    const action = this.historyManager.undo(this.session);
    if (!action) return null;
    this.emit("engine:undo", { payload: action });
    return action;
  }

  // ── Snapshot / Restore ─────────────────────────────────────────────────────

  snapshot(): IEngineSnapshot {
    return {
      history: this.historyManager.history.map(a => a.toJSON()),
      policies: Array.from(this._policies.keys()),
      crdt: this.session.saveToBase64()
    };
  }

  toJSON(): IEngineSnapshot { return this.snapshot(); }

  restore(snapshot: DeepReadonly<IEngineSnapshot>): this {
    this._assertTimelineChangeAllowed("restore");
    if (!snapshot) return this;
    if (snapshot.crdt) {
      this._loadAndRehydrate(snapshot.crdt, false);
    } else {
      this._rehydrateFacades();
    }
    this.historyManager.restoreHistory(snapshot.history ?? []);
    if (snapshot.crdt) this._emitLoadedStateUpdated();
    this.emit("engine:restored", { payload: { history: this.historyManager.history.length } });
    return this;
  }

  private _assertTimelineChangeAllowed(operation: string): void {
    if (this._closed) throw new Error("Engine is closed.");
    if (this.network !== undefined || this.sync !== undefined) {
      throw new Error(`Cannot ${operation} while network or sync is attached; disconnect first.`);
    }
    if (this.isDispatching) throw new Error(`Cannot ${operation} while a public dispatch is in flight.`);
    if (this.ruleEngine?.isIdle === false) throw new Error(`Cannot ${operation} while rules are in flight.`);
  }

  /** Rebind all document-backed facades without writing initialization state. */
  private _rehydrateFacades(): void {
    const session = this.session as Chronicle;
    const spaceName = this.space?.name ?? "main-space";
    const state = session.state as any;

    this.space = Space.fromDocument(session, spaceName);
    this.stack = state.stack ? Stack.fromDocument(session) : null;
    this.source = state.source ? Source.fromDocument(session) : null;
  }

  private _loadAndRehydrate(data: string, emitStateUpdated = true): void {
    this._suppressStateRelay = true;
    try {
      this.session.loadFromBase64(data);
    } finally {
      this._suppressStateRelay = false;
    }
    this._rehydrateFacades();
    if (emitStateUpdated) this._emitLoadedStateUpdated();
  }

  private _emitLoadedStateUpdated(): void {
    this.emit("state:updated", {
      type: "state:updated",
      payload: { doc: this.session.state, source: "load" },
      ts: Date.now(),
    });
  }

  // ── Compaction / Fork / Merge ──────────────────────────────────────────────

  /**
   * Compact the CRDT document by discarding history.
   * Creates a fresh document from current state, dropping all change history.
   * This dramatically reduces document size (e.g., 208 KB → 0.1 KB at 100k ops).
   *
   * Important: After compaction, the document cannot merge with pre-compaction
   * documents. All peers must compact at the same point (epoch boundary).
   * Compaction is rejected while network or sync is attached; disconnect first.
   * Use this at game-phase boundaries or when document size becomes problematic.
   */
  compact(): void {
    this._assertTimelineChangeAllowed("compact");
    this.session.newEpoch();
    // Clear history — old snapshots are invalid after compaction
    this.historyManager.clear();
    this.emit("engine:compacted", {});
  }

  /**
   * Convert pre-sidecar Stack, Space, and Source state in one atomic change.
   *
   * Legacy Source state cannot be inferred safely from nominal token IDs. Its
   * persisted stack IDs must therefore be paired explicitly with their Stack
   * facades. All validation and deterministic identity assignment happens
   * before the Chronicle transaction; the Source facade is rebound only after
   * that transaction succeeds.
   */
  migrateLegacyContainers(options?: LegacyContainerMigrationOptions): void {
    if (this.network !== undefined || this.sync !== undefined) {
      throw new Error("Cannot migrate legacy containers while network or sync is attached; disconnect first.");
    }

    const state = this.session.state as any;
    const plan = buildContainerMigrationPlan(state, options);

    this.session.change("migrate legacy containers", (doc) => {
      const target = doc as any;
      if (plan.stack && target.stack) {
        target.stack.stack = plan.stack.entries;
        target.stack.stackRanks = plan.stack.ranks;
        target.stack.orderingVersion = ORDERING_VERSION;
      }
      if (plan.space) {
        target.zones = plan.space.zones;
        target.zoneRanks = plan.space.ranks;
        target.zoneOrderingVersion = ORDERING_VERSION;
      }
      if (plan.source && target.source) {
        target.source.stackIds = plan.source.stackIds;
        target.source.tokens = plan.source.entries;
        target.source.tokenRanks = plan.source.ranks;
        target.source.orderingVersion = ORDERING_VERSION;
      }
    });

    if (plan.source && this.source) {
      this.source._rebindStackBindings(plan.source.bindings);
    }
  }

  /**
   * Fork the engine: create a divergent copy with its own CRDT branch.
   * Changes to the fork can be merged back via mergeFrom().
   *
   * The fork shares ancestry with the original, so divergent changes merge
   * via CRDT conflict resolution (last-write-wins for scalars, CRDT semantics
   * for collections).
   *
   * Use case: explore alternative game timelines, "what-if" scenarios.
   */
  fork(): Engine {
    const forkedSession = this.session.fork();
    const forkedChronicle = forkedSession as Chronicle;
    // Bind no-write facades before construction so the constructor validates
    // one canonical session and installs exactly one state relay on it.
    return new Engine({
      session: forkedSession,
      stack: this.stack ? Stack.fromDocument(forkedChronicle) : null,
      space: Space.fromDocument(forkedChronicle, this.space?.name ?? "main-space"),
      source: this.source ? Source.fromDocument(forkedChronicle) : null,
      localActions: this._localActions,
      useWebRTC: this._useWebRTC,
      networkOptions: this._networkOptions,
      profiler: this._profiler,
    });
  }

  /**
   * Merge changes from a forked engine back into this one.
   * CRDT conflict resolution handles divergent changes automatically.
   */
  mergeFrom(fork: Engine): void {
    // Merge changes are outside this engine's local action history, so no
    // checkpoint captured before the merge may be used afterward.
    this.historyManager.invalidateCheckpoints();
    this.session.merge(fork.session);
    this.emit("engine:merged", { from: fork });
    this.emit("state:updated", { source: "merge" });
  }

  // ── Persistence (StorageAdapter) ──────────────────────────────────────────

  private _storageAdapter: any = null;
  private _autoSaveTimer: any = null;

  /**
   * Attach a storage adapter for persistence.
   * After attaching, call persist() to save or resume() to load.
   *
   * @param adapter - StorageAdapter instance (FilesystemAdapter, IndexedDBAdapter, etc.)
   */
  useStorage(adapter: any): this {
    this._storageAdapter = adapter;
    return this;
  }

  /**
   * Save the current game state to the storage adapter.
   *
   * @param name - Unique name for this save (default: 'autosave')
   * @param description - Optional description
   */
  async persist(name: string = 'autosave', description?: string): Promise<void> {
    if (!this._storageAdapter) throw new Error('No storage adapter attached. Call engine.useStorage(adapter) first.');
    const data = this.session.saveToBase64();
    await this._storageAdapter.save(name, data, description);
    this.emit('engine:saved', { payload: { name } });
  }

  /**
   * Load a saved game state from the storage adapter.
   *
   * @param name - Name of the save to load (default: 'autosave')
   * @returns true if a save was found and loaded, false if no save exists
   */
  async resume(name: string = 'autosave'): Promise<boolean> {
    this._assertTimelineChangeAllowed("resume");
    if (!this._storageAdapter) throw new Error('No storage adapter attached. Call engine.useStorage(adapter) first.');
    const before = this.session.state;
    const generation = this.historyManager.timelineGeneration;
    const saved = await this._storageAdapter.load(name);
    this._assertTimelineChangeAllowed("resume");
    if (!saved) return false;
    // A no-op can advance history without changing the document. Never
    // overwrite either kind of progress made while the adapter awaited I/O.
    if (this.session.state !== before || this.historyManager.timelineGeneration !== generation) {
      throw new Error("Cannot resume: the document or action history changed while loading.");
    }
    this._loadAndRehydrate(saved.data, false);
    // A resumed document has no relationship to the current action log or
    // checkpoint snapshots. Keep the loaded state, but discard stale history.
    this.historyManager.clear();
    this._emitLoadedStateUpdated();
    this.emit('engine:restored', { payload: { name, timestamp: saved.metadata.timestamp } });
    return true;
  }

  /**
   * List all saved games.
   */
  async listSaves(): Promise<any[]> {
    if (!this._storageAdapter) throw new Error('No storage adapter attached. Call engine.useStorage(adapter) first.');
    return this._storageAdapter.list();
  }

  /**
   * Delete a saved game.
   */
  async deleteSave(name: string): Promise<void> {
    if (!this._storageAdapter) throw new Error('No storage adapter attached. Call engine.useStorage(adapter) first.');
    await this._storageAdapter.delete(name);
    this.emit('engine:saveDeleted', { payload: { name } });
  }

  /**
   * Enable auto-save at a regular interval.
   *
   * @param intervalMs - Interval in milliseconds (default: 30000)
   * @param name - Save name (default: 'autosave')
   */
  enableAutoSave(intervalMs: number = 30000, name: string = 'autosave'): this {
    if (this._autoSaveTimer) clearInterval(this._autoSaveTimer);
    const timer = setInterval(() => {
      this.persist(name).catch(err => {
        if (this.debug) console.warn('[Engine] Auto-save failed:', err.message);
      });
    }, intervalMs);
    // Don't let the auto-save timer keep a Node.js process alive. `.unref()`
    // is Node-specific; guard it so browser environments (which return a
    // number from setInterval) are unaffected.
    if (typeof timer === 'object' && timer !== null && typeof (timer as any).unref === 'function') {
      (timer as any).unref();
    }
    this._autoSaveTimer = timer;
    return this;
  }

  /**
   * Disable auto-save.
   */
  disableAutoSave(): this {
    if (this._autoSaveTimer) {
      clearInterval(this._autoSaveTimer);
      this._autoSaveTimer = null;
    }
    return this;
  }

  // ── State / Describe ───────────────────────────────────────────────────────

  get state(): IEngineState {
    return {
      version: "0.4.0",
      turn: this._gameState.turn ?? null,
      agents: this._agents,
      stack: this.stack,
      space: this.space,
      source: this.source
    };
  }

  describe({ detail = false } = {}): any {
    const { stack, space, source } = this;
    const agents = this.state.agents?.map((p: any) => ({
      name: p.name,
      inventoryCount: p.inventory?.length ?? 0,
      discardCount: p.discard?.length ?? 0,
      turns: p.turns ?? 0,
      active: p.active ?? false
    })) ?? [];

    const summary = {
      version: this.state.version,
      turn: this.state.turn ?? null,
      agents,
      stack: stack ? { remaining: stack.size, drawn: stack.drawn?.length ?? 0 } : null,
      space: space ? { zones: space.zones, totalPlacements: space.cards().length } : null,
      source: source ? { remaining: source.tokens?.length ?? 0, burned: source.burned?.length ?? 0, policy: source.policy ?? null } : null
    };

    if (!detail) return summary;
    return {
      ...summary,
      stackState: stack?.toJSON?.() ?? null,
      spaceState: space?.snapshot?.() ?? null,
      sourceState: source?.inspect?.() ?? null
    };
  }
}
