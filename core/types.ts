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
 * core/types.ts
 */

export type TokenId = string;

export interface TokenMeta {
  [key: string]: any;
}

export interface IToken {
  id: TokenId;
  label: string | null;
  group: string | null;
  text: string;
  meta: TokenMeta;
  char: string;
  kind: string;
  index: number;
  
  _rev?: boolean;
  _tags?: Set<string>;
  _attachments?: any[]; 
  _attachedTo?: string;
  _attachmentType?: string;

  _merged?: boolean;
  _mergedInto?: string;
  _mergedFrom?: string[];
  _mergedAt?: number;
  _split?: boolean;
  _splitInto?: string[];
  _splitFrom?: string;
  _splitIndex?: number;
  _splitAt?: number;

  /** Internal identity for one membership entry (distinct from nominal id). */
  _entryId?: string;
  /** Source-only association used to remove one source stack precisely. */
  _sourceStackId?: string;
}

export interface ReversalPolicy {
  enabled: boolean;
  chance: number;
  jitter: number;
}

export interface IActionPayload {
  [key: string]: unknown;
}

export interface IAction {
  type: string;
  payload: IActionPayload;
  seed?: number | null;
  reversible?: boolean;
  timestamp?: number;
}

export interface IPlacementCRDT {
  id: string;
  tokenId: string;
  tokenSnapshot: IToken;
  x: number | null;
  y: number | null;
  faceUp: boolean;
  label: string | null;
  ts: number;
  reversed: boolean;
  tags: string[];
}

export interface IStackState {
  stack: IToken[];
  drawn: IToken[];
  discards: IToken[];
  /** Version of the stable-identity/rank sidecar format. */
  orderingVersion?: number;
  /** CRDT sidecar ordering for stack membership entries. */
  stackRanks?: Record<string, number>;
  /** Nominal token template used to restore this stack. */
  resetTemplate?: IToken[];
  /** Reset-created membership entries keyed by stable entry identity. */
  resetEntries?: Record<string, IToken>;
}

export interface ReshufflePolicy {
  threshold: number | null;
  mode: "auto" | "manual";
}

export interface ISourceState {
  stackIds: string[];
  tokens: IToken[];
  burned: IToken[];
  seed: number | null;
  reshufflePolicy: ReshufflePolicy;
  /** Version of the stable-identity/rank sidecar format. */
  orderingVersion?: number;
  /** CRDT sidecar ordering for source membership entries. */
  tokenRanks?: Record<string, number>;
  /** Nominal reset templates keyed by persisted stable stack ID. */
  resetTemplates?: Record<string, IToken[]>;
  /** Reset-created membership entries keyed first by persisted stack ID. */
  resetEntries?: Record<string, Record<string, IToken>>;
}

export interface IGameLoopState {
  turn: number;
  running: boolean;
  activeAgentIndex: number;
  phase: string;
  maxTurns: number;
}

// Rule State
export interface IRuleState {
  fired: Record<string, number>; // Maps RuleName -> Timestamp
}

export interface HyperTokenState {
  zones?: Record<string, IPlacementCRDT[]>;
  /** CRDT sidecar ordering, keyed first by zone and then placement id. */
  zoneRanks?: Record<string, Record<string, number>>;
  /** Version of the stable-identity/rank sidecar format for zones. */
  zoneOrderingVersion?: number;
  stack?: IStackState;
  source?: ISourceState;
  gameLoop?: IGameLoopState;
  rules?: IRuleState;
  agents?: Record<string, unknown>;
  version?: string;
  nullifiers?: Record<string, number>; // Map<NullifierHash, Timestamp>
  [key: string]: unknown;
}
