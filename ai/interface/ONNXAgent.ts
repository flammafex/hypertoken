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

import { Emitter } from "../../core/events.js";
import type { SimulationAgent } from "../../engine/GameSimulation.js";
import { createRLDecision, type RLPlayerFrame, type RLPlayerOptions } from "./RLPlayer.js";

interface OrtInferenceSession {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array }>>;
  release?(): Promise<void>;
}

interface OrtModule {
  InferenceSession: { create(path: string): Promise<OrtInferenceSession> };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
}

interface LoadedModel {
  ort: OrtModule;
  session: OrtInferenceSession;
  metadata: ONNXMetadata | null;
  pending: Set<Promise<unknown>>;
}

async function release(model?: LoadedModel) {
  if (!model) return;
  await Promise.allSettled(model.pending);
  await model.session.release?.();
}

export interface ONNXAgentOptions {
  modelPath?: string;
  metadataPath?: string;
  /** Sampling requires nonnegative legal weights and a supplied random stream. */
  selectionStrategy?: "argmax" | "sample";
}

export interface ONNXMetadata {
  env?: string;
  actions?: string[];
  observationFeatures?: string[];
  observationShape?: number[];
  observation_features?: string[];
  _export_info?: {
    algorithm?: string;
    observation_shape?: number[];
    action_type?: string;
    opset_version?: number;
  };
}

async function loadRuntime(): Promise<OrtModule> {
  const browser = typeof window !== "undefined";
  const existing = browser && (window as Window & { ort?: OrtModule }).ort;
  if (existing) return existing;
  const name = browser ? "onnxruntime-web" : "onnxruntime-node";
  try {
    return await import(name) as OrtModule;
  } catch (cause) {
    throw new Error(`ONNX Runtime unavailable. Install ${name}.`, { cause });
  }
}

async function loadMetadata(path: string): Promise<ONNXMetadata> {
  if (typeof window === "undefined" && !/^https?:\/\//i.test(path)) {
    const fsModule = "node:fs/promises";
    const { readFile } = await import(fsModule) as typeof import("node:fs/promises");
    return JSON.parse(await readFile(path.startsWith("file:") ? new URL(path) : path, "utf8"));
  }
  const response = await fetch(path);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Experimental discrete policy. The host owns the session and submits the choice. */
export class ONNXAgent extends Emitter {
  private model?: LoadedModel;
  private generation = 0;
  private lifecycle = Promise.resolve();
  private readonly options: ONNXAgentOptions;

  constructor(options: ONNXAgentOptions = {}) {
    super();
    this.options = { ...options };
    if (options.selectionStrategy !== undefined && !["argmax", "sample"].includes(options.selectionStrategy)) {
      throw new TypeError("Invalid ONNX selection strategy.");
    }
  }

  get ready() { return this.model !== undefined; }

  async load(modelPath = this.options.modelPath, metadataPath = this.options.metadataPath): Promise<void> {
    if (!modelPath) throw new Error("No model path provided");
    return this.changeModel(modelPath, metadataPath);
  }

  dispose(): Promise<void> {
    return this.changeModel();
  }

  private changeModel(modelPath?: string, metadataPath?: string): Promise<void> {
    // Stop accepting work immediately. Serialize creation and release so even a
    // dispose during replacement waits for *all* previously started sessions.
    const generation = ++this.generation;
    const previous = this.model;
    this.model = undefined;
    const operation = this.lifecycle.then(async () => {
      await release(previous);
      if (!modelPath) {
        this.emit("agent:disposed", {});
        return;
      }
      if (generation !== this.generation) throw new Error("ONNX model load superseded.");
      await this.openModel(generation, modelPath, metadataPath);
    });
    // A superseded or failed load rejects its own caller, not subsequent work.
    this.lifecycle = operation.catch(() => {});
    return operation;
  }

  private async openModel(generation: number, modelPath: string, metadataPath?: string): Promise<void> {
    const ort = await loadRuntime();
    const metadata = metadataPath ? await loadMetadata(metadataPath) : /\.onnx$/.test(modelPath)
      ? await loadMetadata(modelPath.replace(/\.onnx$/, ".json")).catch(() => null) : null;
    const session = await ort.InferenceSession.create(modelPath);
    if (generation !== this.generation) {
      await session.release?.();
      throw new Error("ONNX model load superseded.");
    }
    this.model = { ort, session, metadata, pending: new Set() };
    this.emit("agent:loaded", { modelPath });
  }

  async predict(observation: readonly number[]): Promise<Float32Array> {
    if (!this.model) throw new Error("Model not loaded. Call load() first.");
    const model = this.model;
    const { ort, session } = model;
    const input = Float32Array.from(observation);
    if (!input.length || !input.every(Number.isFinite)) throw new TypeError("Expected finite float32 features.");
    const tensor = new ort.Tensor("float32", input, [1, input.length]);
    const inference = session.run({ [session.inputNames[0]]: tensor });
    model.pending.add(inference);
    try {
      const output = await inference;
      if (this.model !== model) throw new Error("ONNX model changed during inference.");
      const scores = output[session.outputNames[0]]?.data;
      if (!(scores instanceof Float32Array)) throw new TypeError("Expected a float32 model output.");
      return scores;
    } finally {
      model.pending.delete(inference);
    }
  }

  selectAction(scores: Float32Array, mask: readonly boolean[], random?: () => number): number {
    if (mask.length !== scores.length) throw new RangeError("Expected one score per action slot.");
    const sample = this.options.selectionStrategy === "sample";
    let best = -1, total = 0;
    for (let i = 0; i < scores.length; i++) {
      if (mask[i] !== true) continue;
      const value = scores[i];
      if (!Number.isFinite(value) || (sample && value < 0)) throw new RangeError("Invalid legal action score.");
      if (best < 0 || value > scores[best]) best = i;
      total += value;
    }
    if (best < 0) throw new Error("No legal action.");
    if (!sample) return best;
    if (!total) throw new RangeError("Expected positive legal weight.");
    if (!random) throw new TypeError("Sampling requires a random source.");
    const draw = random();
    if (!(draw >= 0 && draw < 1) || !Number.isFinite(draw)) throw new RangeError("Invalid random draw.");
    let remaining = draw * total;
    for (let i = 0; i < scores.length; i++) {
      if (mask[i] !== true || scores[i] === 0) continue;
      best = i;
      remaining -= scores[i];
      if (remaining < 0) break;
    }
    return best;
  }

  /** Return a policy slot for adapter.play(frame.menuId, slot). */
  async choose(frame: Pick<RLPlayerFrame, "observation" | "actionMask">, random?: () => number): Promise<number> {
    const { observation, actionMask } = frame;
    const mask = [...actionMask];
    if (!mask.includes(true)) throw new Error("No legal action.");
    const { generation, model } = this;
    const scores = await this.predict(observation);
    if (generation !== this.generation || model !== this.model) throw new Error("ONNX model changed during inference.");
    const slot = this.selectAction(scores, mask, random);
    this.emit("agent:decision", { slot });
    return slot;
  }

  /** Translate slots back to legal menu indices, retaining parameterized commands. */
  asSimulationAgent<View, Moves>(
    options: Pick<RLPlayerOptions<View, Moves>, "observationSize" | "actionCount" | "encode" | "actionId">,
  ): SimulationAgent<View, Moves> {
    const project = createRLDecision(options);
    return async (source, random) => {
      const frame = project(source);
      const slot = await this.choose(frame, () => random.next());
      return source.legalMoves.indexOf(frame.actions[slot]!);
    };
  }

  getInfo() {
    return {
      inputs: [...this.model?.session.inputNames ?? []], outputs: [...this.model?.session.outputNames ?? []],
      metadata: this.model?.metadata ?? null,
    };
  }

}
