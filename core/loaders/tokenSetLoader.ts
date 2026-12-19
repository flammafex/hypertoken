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
import { snapshot, type DeepReadonly } from "../gameData.js";
import type { IToken } from "../types.js";

export interface TokenSetInput {
  name?: unknown;
  kind?: unknown;
  description?: unknown;
  tokens?: unknown;
}

type Piece = Pick<IToken, "id" | "label" | "group" | "text" | "meta" | "char" | "kind" | "index">;

export type ParsedTokenSet = DeepReadonly<{
  name: string;
  kind: string;
  description: string;
  tokens: Piece[];
}>;

type RawToken = Partial<IToken> & {
  suit?: string | null;
  rank?: string | null;
};

/**
 * Normalize, validate, and load token set JSON
 * for use by the headless runtime (no DOM).
 */
function clean(str: unknown): string {
  return String(str ?? "").trim();
}

function normalizeTokens(data: TokenSetInput): Piece[] {
  const kind = clean(data.kind) || "default";
  if (!Array.isArray(data.tokens))
    throw new Error("Stack JSON must include tokens[]");

  const explicitIds = new Set<string>();
  return data.tokens.map((raw, i) => {
    const t = (raw && typeof raw === "object" ? raw : {}) as RawToken;
    const explicitId = typeof t.id === "string" && t.id.length > 0 ? t.id : null;
    if (explicitId !== null) {
      if (explicitIds.has(explicitId)) {
        throw new Error(`Duplicate token ID: ${explicitId}`);
      }
      explicitIds.add(explicitId);
    }

    return {
      id: explicitId ?? "",
      group: t.group ?? t.suit ?? null,
      label: t.label ?? t.rank ?? t.id ?? `token-${i}`,
      text: t.text ?? "",
      meta: t.meta ?? {},
      char: t.char ?? "□",
      kind,
      index: i,
    };
  });
}

/** Parse an in-memory stack object into a normalized stack structure */
export function parseTokenSetObject(input: TokenSetInput): ParsedTokenSet {
  const data = snapshot(input, { label: "Token set", source: "position" });
  const stack = {
    name: clean(data.name) || "Untitled Set",
    kind: clean(data.kind) || "default",
    description: clean(data.description) || "",
    tokens: normalizeTokens(data)
  };

  // Ensure unique IDs for all tokens
  const used = new Set(stack.tokens.map(t => t.id).filter(Boolean));
  for (const tok of stack.tokens) {
    if (!tok.id) {
      let base = `${stack.kind}-${tok.group ?? ""}-${tok.label ?? ""}`
        .toLowerCase()
        .replace(/\s+/g, "-")
        .replace(/[^a-z0-9\-]/g, "");
      if (!base) base = `${stack.kind}-token`;
      let id = base, n = 2;
      while (used.has(id)) id = `${base}-${n++}`;
      tok.id = id;
      used.add(id);
    }
  }
  return snapshot(stack, { label: "Token set", source: "position" });
}

/** Load and parse a token set from a URL using the supplied or global fetch. */
export async function loadTokenSetJSON(url: string, fetchImpl?: typeof fetch): Promise<ParsedTokenSet> {
  const loader = fetchImpl ?? globalThis.fetch;
  if (typeof loader !== "function") {
    throw new Error("No fetch implementation available");
  }

  const response = await loader(url);
  if (!response.ok) {
    throw new Error(`Failed to load token set: ${url}`);
  }
  return parseTokenSetObject(await response.json());
}

