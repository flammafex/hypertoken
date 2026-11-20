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
 * Build script for the Liar's Dice web app (the browser UI for examples/liars-dice).
 *
 *   node examples/liars-dice/web/build.js
 *
 * Bundles LiarsDiceGame, LiarsDiceBot and the HyperToken Engine from liars-dice-entry.js into:
 *   liars-dice.bundle.min.js  - what the page loads (minified, no sourcemap)
 *   liars-dice.bundle.js      - readable dev build with a sourcemap (not loaded)
 *   automerge.wasm      - Automerge's WASM, loaded by the page next to the bundle
 *
 * Uses the same Node shims as core/browser/build.js (see docs/BROWSER.md),
 * with one difference: instead of Automerge's fullfat_base64 entry point,
 * which inlines the WASM as a 3.6 MB base64 string, it bundles the "slim"
 * entry point and ships the .wasm as its own file. That's about 25% less to
 * download, and the browser can compile the WASM while it streams in.
 * liars-dice-web.js calls initAutomerge() before creating an Engine.
 */
import * as esbuild from 'esbuild';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { statSync, readFileSync, copyFileSync } from 'fs';
import { gzipSync } from 'zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../../..');
const SHIMS = join(ROOT, 'core/browser/shims.js');
const AUTOMERGE = join(ROOT, 'node_modules/@automerge/automerge/dist');

const shared = {
  entryPoints: [join(__dirname, 'liars-dice-entry.js')],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  platform: 'browser',
  resolveExtensions: ['.ts', '.js', '.mjs'],
  alias: {
    '@automerge/automerge': join(AUTOMERGE, 'mjs/entrypoints/slim.js'),
    'node:buffer': 'buffer',
    'node:events': 'events',
    'node:crypto': SHIMS,
    'node:worker_threads': SHIMS,
    'node:url': SHIMS,
    'node:path': SHIMS,
    'events': 'events',
    'ws': SHIMS,
  },
  define: {
    'process.env.NODE_ENV': '"production"',
    'global': 'globalThis',
  },
  legalComments: 'none',
  logLevel: 'warning',
};

function size(file) {
  const bytes = statSync(file).size;
  const gz = gzipSync(readFileSync(file), { level: 9 }).length;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB, ${(gz / 1024 / 1024).toFixed(2)} MB gzipped`;
}

async function build() {
  try {
    const dev = join(__dirname, 'liars-dice.bundle.js');
    await esbuild.build({ ...shared, outfile: dev, sourcemap: true });
    console.log(`✓ Built liars-dice.bundle.js (${size(dev)})`);

    const min = join(__dirname, 'liars-dice.bundle.min.js');
    await esbuild.build({ ...shared, outfile: min, minify: true });
    console.log(`✓ Built liars-dice.bundle.min.js (${size(min)})`);

    const wasm = join(__dirname, 'automerge.wasm');
    copyFileSync(join(AUTOMERGE, 'automerge.wasm'), wasm);
    console.log(`✓ Copied automerge.wasm (${size(wasm)})`);
    console.log('\nServe examples/liars-dice/web and open index.html to play.');
  } catch (error) {
    console.error('Build failed:', error);
    process.exit(1);
  }
}

build();
