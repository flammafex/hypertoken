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

export type CheckpointKind = "checkpoint" | "export" | "result" | "compaction";

export interface CheckpointAttestationRequest {
  digest: string;
  kind: CheckpointKind;
  version: string;
}

export interface CheckpointAttestationResult {
  proofBundle: unknown;
}

export interface CheckpointAttester {
  attest(request: CheckpointAttestationRequest): Promise<CheckpointAttestationResult>;
}

export type CheckpointAttestationErrorCode = "INVALID_REQUEST" | "NOT_CONFIGURED";

export class CheckpointAttestationError extends Error {
  readonly code: CheckpointAttestationErrorCode;

  constructor(code: CheckpointAttestationErrorCode, message: string) {
    super(message);
    this.name = "CheckpointAttestationError";
    this.code = code;
  }
}

export class InvalidCheckpointAttestationRequestError extends CheckpointAttestationError {
  constructor(message: string) {
    super("INVALID_REQUEST", message);
    this.name = "InvalidCheckpointAttestationRequestError";
  }
}

export class CheckpointAttesterNotConfiguredError extends CheckpointAttestationError {
  constructor() {
    super("NOT_CONFIGURED", "No checkpoint attester is configured.");
    this.name = "CheckpointAttesterNotConfiguredError";
  }
}
