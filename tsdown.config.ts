import { defineConfig } from 'tsdown';

export default [
  defineConfig({
    entry: {
      'index': 'src/index.ts',
      'adapters/admin': 'src/adapters/admin.ts',
      'adapters/memory': 'src/adapters/memory.ts',
      'adapters/web': 'src/adapters/web.ts',
      'zod/index': 'src/zod/index.ts',
    },
    format: ['esm', 'cjs'],
    dts: true,
    clean: true,
    sourcemap: true,
    deps: {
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
    entry: { 'yaml/index': 'src/yaml/index.ts' },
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
