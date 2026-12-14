import { defineConfig } from 'tsup';

// Two builds share dist/ with the UI, export and grammar builds, so each cleans only its own output (the UI build
// empties dist/ui itself). tsup deletes `**/*` plus the `clean` patterns, so these are exclusions: keep every
// subfolder, and every top-level file except this build's own.
export default defineConfig([
  {
    entry: ['src/cli.ts'],
    format: ['esm'],
    target: 'node18',
    clean: ['!*/**', '!!(cli.js*)'],
    banner: { js: '#!/usr/bin/env node' },
  },
  {
    // Symbol extraction worker for large scans (src/engine/symbols/pool.ts), next to cli.js so it finds dist/grammars.
    entry: { 'symbols-worker': 'src/engine/symbols/worker.ts' },
    format: ['esm'],
    target: 'node18',
    platform: 'node',
    clean: ['!*/**', '!!(symbols-worker.js*)'],
    splitting: false,
  },
  {
    // Agent hook: one self-contained file (node: built-ins only), run as `node hook.mjs <agent> <event>`.
    entry: { hook: 'src/hook/hook.ts' },
    format: ['esm'],
    target: 'node18',
    platform: 'node',
    clean: ['!*/**', '!!(hook.mjs*)'],
    outExtension: () => ({ js: '.mjs' }),
    noExternal: [/.*/],
    removeNodeProtocol: false,
    splitting: false,
  },
  {
    // SkyForge plugin: one self-contained ESM file (node: built-ins only), copied into ~/.skyforge/plugin/.
    entry: { 'livemap-skyforge': 'plugins/servicenow/skyforge-plugin/plugin.ts' },
    format: ['esm'],
    target: 'node18',
    platform: 'node',
    clean: ['!*/**', '!!(livemap-skyforge.js*)'],
    noExternal: [/.*/],
    removeNodeProtocol: false,
    splitting: false,
    banner: { js: '// LiveMap plugin for SkyForge. Built from plugins/servicenow/skyforge-plugin/plugin.ts by npm run build; do not edit.' },
  },
]);
