#!/usr/bin/env node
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

/**
 * Build script for Heads Up, the browser UI for examples/poker.
 *
 *   node examples/poker/web/build.js
 *
 * Bundles the poker definition, hand evaluator and bot from poker-entry.js into:
 *   poker.bundle.min.js  - what the page loads (minified, no sourcemap)
 *   poker.bundle.js      - readable dev build with a sourcemap (not loaded)
 *   automerge.wasm      - loaded by the browser before the first hand
 */
import * as esbuild from 'esbuild';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { statSync, readFileSync, copyFileSync } from 'fs';
import { gzipSync } from 'zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../../..');
const shims = join(root, 'core/browser/shims.js');
const automerge = join(root, 'node_modules/@automerge/automerge/dist');

const shared = {
  entryPoints: [join(__dirname, 'poker-entry.js')],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  platform: 'browser',
  resolveExtensions: ['.ts', '.js', '.mjs'],
  alias: {
    '@automerge/automerge': join(automerge, 'mjs/entrypoints/slim.js'),
    'node:buffer': 'buffer',
    'node:events': 'events',
    'node:crypto': shims,
    'node:worker_threads': shims,
    'node:url': shims,
    'node:path': shims,
    'ws': shims,
  },
  define: { 'process.env.NODE_ENV': '"production"', 'global': 'globalThis' },
  legalComments: 'none',
  logLevel: 'warning',
};

function size(file) {
  const bytes = statSync(file).size;
  const gz = gzipSync(readFileSync(file), { level: 9 }).length;
  return `${(bytes / 1024).toFixed(1)} KB, ${(gz / 1024).toFixed(1)} KB gzipped`;
}

async function build() {
  try {
    const dev = join(__dirname, 'poker.bundle.js');
    await esbuild.build({ ...shared, outfile: dev, sourcemap: true });
    console.log(`✓ Built poker.bundle.js (${size(dev)})`);

    const min = join(__dirname, 'poker.bundle.min.js');
    await esbuild.build({ ...shared, outfile: min, minify: true });
    copyFileSync(join(automerge, 'automerge.wasm'), join(__dirname, 'automerge.wasm'));
    console.log(`✓ Built poker.bundle.min.js (${size(min)})`);
    console.log('\nServe examples/poker/web and open index.html to play.');
  } catch (error) {
    console.error('Build failed:', error);
    process.exit(1);
  }
}

build();
