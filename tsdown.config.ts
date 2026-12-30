import { defineConfig } from 'tsdown';

export default [
  defineConfig({
    entry: {
      'index': 'src/index.ts',
      'adapters/admin': 'src/adapters/admin.ts',
      'adapters/memory': 'src/adapters/memory.ts',
      'adapters/web': 'src/adapters/web.ts',
      'zod/index': 'src/zod/index.ts',
      // Keep YAML model constraints on the same declarations as models imported from the core.
      'yaml/index': 'src/yaml/index.ts',
      'yaml/runtime': 'src/yaml/runtime.ts',
      'react/index': 'src/react/index.ts',
      'vue/index': 'src/vue/index.ts',
      'svelte/index': 'src/svelte/index.ts',
    },
    format: ['esm', 'cjs'],
    dts: true,
    clean: true,
    sourcemap: true,
    deps: {
      alwaysBundle: ['yaml'],
      neverBundle: [
        'firebase-admin',
        'firebase-admin/firestore',
        'firebase',
        'firebase/firestore',
        'zod',
        'react',
        'vue',
        'svelte',
      ],
    },
  }),
  defineConfig({
    entry: { 'codegen/index': 'src/codegen/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    clean: false,
    sourcemap: true,
    deps: {
      alwaysBundle: ['yaml'],
      neverBundle: [
        'firebase-admin',
        'firebase-admin/firestore',
        'firebase',
        'firebase/firestore',
        'zod',
      ],
    },
  }),
  defineConfig({
    entry: { 'vite/index': 'src/vite/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    clean: false,
    sourcemap: true,
    deps: { alwaysBundle: ['yaml'] },
  }),
  defineConfig({
    entry: { cli: 'src/cli/index.ts' },
    format: ['esm'],
    dts: false,
    clean: false,
    banner: { js: '#!/usr/bin/env node' },
    deps: {
      alwaysBundle: ['yaml'],
      neverBundle: [
        'firebase-admin',
        'firebase-admin/firestore',
        'firebase',
        'firebase/firestore',
        'zod',
      ],
    },
  }),
];
