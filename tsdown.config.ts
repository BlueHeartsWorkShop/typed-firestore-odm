import { defineConfig } from 'tsdown';

export default defineConfig({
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
});
