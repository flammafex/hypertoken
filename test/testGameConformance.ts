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

import { readFile } from "node:fs/promises";
import * as api from "../core/index.js";
import { MemoryAdapter } from "../core/storage/index.js";
import { runConformance } from "./gameConformance.js";

const historical = JSON.parse(await readFile(new URL("./fixtures/draw-v2.json", import.meta.url), "utf8"));
const { batch } = await runConformance(api, new MemoryAdapter(), historical);
console.log(`✓ v2 replay, privacy, continuation and ${batch.summary.count} seeded cases ` +
  `(${batch.summary.totalDecisions} accepted decisions per backend and retention mode)`);
