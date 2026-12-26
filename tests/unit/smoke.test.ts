import { describe, expect, it } from 'vitest';
import * as typedFirestoreOdm from '../../src/index';
import * as adminEntry from '../../src/adapters/admin';
import * as webEntry from '../../src/adapters/web';
import * as zodEntry from '../../src/zod/index';

describe('typed-firestore-odm entrypoints', () => {
  it('exports core primitives', () => {
    expect(typedFirestoreOdm.Model).toBeDefined();
    expect(typedFirestoreOdm.Collection).toBeDefined();
    expect(typedFirestoreOdm.CollectionGroup).toBeDefined();
    expect(typedFirestoreOdm.Document).toBeDefined();
    expect(typedFirestoreOdm.ArchiveCollection).toBeDefined();
    expect(typedFirestoreOdm.transaction).toBeDefined();
  });

  it('exports schema and converter utilities', () => {
    expect(typedFirestoreOdm.isBaseSchema).toBeDefined();
    expect(typedFirestoreOdm.pipeline).toBeDefined();
  });

  it('exports isolated adapter and zod entrypoints', () => {
    expect(adminEntry).toBeDefined();
    expect(webEntry).toBeDefined();
    expect(zodEntry).toBeDefined();
  });
});

