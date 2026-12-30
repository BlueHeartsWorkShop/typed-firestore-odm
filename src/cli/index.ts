import { lstatSync, mkdirSync, readFileSync, realpathSync, statSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createMemoryAdapter } from '../adapters/memory';
import {
  diagnoseModelsConfig,
  diffModelsConfig,
  formatDoctorReport,
  formatSchemaDiff,
  generateFirestoreIndexes,
  generateFirestoreRules,
  generateRulesTests,
  generateJsonSchema,
  generateOpenApi,
  introspectDocuments,
  generateFixtures,
  generateTypeDeclarations,
  generateTypeScript,
  loadModels,
  loadOdmConfig,
} from '../codegen';
import type { LoadedModels, OdmConfig } from '../codegen';
import { assertDistinctOutputs, readIfExists, resolveExistingPath, resolveSymlinks } from '../codegen/output-files';
import { seedDatabase } from '../yaml';

const USAGE = `Usage: typed-firestore-odm <command>

Commands:
  generate [input]   Generate TypeScript models from a YAML file, a YAML
                     directory, or (no input) odm.config.yaml / models.yaml
    -o, --out <file>     Output file (default: <input>.gen.ts)
    --types-only        Generate declarations (default: <input>.d.ts or models.d.ts for a directory)
    --no-register      Omit Register augmentation from --types-only declarations
    --schema <library>   zod (default) or valibot
    --indexes <file>     Also write Firestore indexes (firestore.indexes.json)
    --auto-indexes       Infer composite and vector indexes from scopes and vector fields
    --rules <path>       Also write Firestore Security Rules
    --rules-test <path>  Also write @firebase/rules-unit-testing Vitest scaffold
    --json-schema <path> Also write JSON Schema Draft 2020-12 ($defs)
    --openapi <path>     Also write OpenAPI 3.1 document (components.schemas)
    --fixtures <path>    Also write TypeScript test fixture factories
    --import-extension   Extension for fixture model imports ('', '.js', or '.ts')
    --watch              Regenerate when the input changes
    --check              Exit 1 if an output is missing or out of date
  validate [input]   Validate models, rules and indexes without writing files
  doctor [input]     Diagnose common configuration, index, rule, and ref issues
    --json               Output report as JSON
    --strict             Exit 1 when warnings are reported
  seed [input]       Run YAML seeds (in-memory adapter; use --dry-run to validate)
    --dry-run            Seed an in-memory adapter only
    --mode <set|create>  Write mode (default: set)
  diff <before> <after> Compare two YAML model files or directories
    --json               Output report as JSON
    --markdown           Output report as Markdown
    --fail-on-breaking   Exit 1 if breaking changes are detected
    --suggest-migrations Print suggested migrations YAML
  introspect <file>  Infer a starter models.yaml from sample JSON documents
    -o, --out <file>     Output file (default: stdout)
  init [path]        Write a starter YAML file (default: models.yaml)
    --config             Also write odm.config.yaml next to it
    --force              Overwrite existing files

Options:
  -h, --help         Show this help
  -v, --version      Show the version`;

const DIFF_FLAGS = ['markdown', 'fail-on-breaking', 'suggest-migrations'] as const;

const TEMPLATE = `# typed-firestore-odm models
models:
  users:
    timestamps: true
    fields:
      email: string(email)
      name: string
      role: enum(admin, member) = member
      createdAt: timestamp?
      updatedAt: timestamp?
    scopes:
      byRole:
        where:
          role: { eq: $role }
    subcollections:
      posts:
        fields:
          title: string
          tags: string[] = []
  comments:
    fields:
      author: ref(users)
      body: string
seeds:
  users:
    - id: admin
      data:
        email: admin@example.com
        name: Admin
        role: admin
`;

const CONFIG_TEMPLATE = `# typed-firestore-odm config
schema: models.yaml
out: models.gen.ts
schemaLibrary: zod
`;

function version(): string {
  // One level up from dist/cli.mjs, two from src/cli/index.ts.
  for (const candidate of ['../package.json', '../../package.json']) {
    try {
      return JSON.parse(readFileSync(new URL(candidate, import.meta.url), 'utf8')).version;
    } catch {
      // Try the next location.
    }
  }
  return 'unknown';
}

function isSymbolicLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

const report = (error: unknown): void => console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);

const IMPORT_EXTENSIONS = ['', '.js', '.ts'] as const;
type ImportExtension = (typeof IMPORT_EXTENSIONS)[number];

function modelsImportPath(models: string, fixtures: string, importExtension?: ImportExtension): string {
  const path = relative(dirname(resolveSymlinks(fixtures)), resolveSymlinks(models)).split(sep).join('/');
  const rewritten = importExtension === undefined
    ? path
      .replace(/(?:\.d)?\.([cm])ts$/i, (_, prefix: string) => `.${prefix.toLowerCase()}js`)
      .replace(/(?:\.d\.ts|\.tsx?)$/i, '')
    : importExtension === ''
      ? path.replace(/(?:\.d\.[cm]?ts|\.[cm]?tsx?)$/i, '')
      : path
        .replace(/(?:\.d)?\.([cm]?)ts$/i, (_, prefix: string) => `.${prefix.toLowerCase()}${importExtension.slice(1)}`)
        .replace(/\.([cm]?)tsx$/i, (_, prefix: string) => `.${prefix.toLowerCase()}${importExtension.slice(1)}`);
  return rewritten.startsWith('../') ? rewritten : `./${rewritten}`;
}

interface ResolvedSource {
  readonly input: string;
  readonly isDir: boolean;
  readonly loaded: LoadedModels;
  readonly odm?: OdmConfig;
  readonly configPath?: string;
}

function resolveSource(target: string | undefined, command: string): ResolvedSource {
  let input = target;
  let odm: { config: OdmConfig; configPath: string } | undefined;
  if (input === undefined) {
    odm = loadOdmConfig(process.cwd());
    if (odm !== undefined) input = odm.config.schema;
    else if (['models.yaml', 'models.yml'].some(f => readIfExists(f) !== undefined)) {
      input = readIfExists('models.yaml') !== undefined ? 'models.yaml' : 'models.yml';
    } else {
      throw new Error(`${command} requires an input file or odm.config.yaml`);
    }
  }
  const resolvedInput = resolveExistingPath(input);
  const loaded = loadModels(resolvedInput);
  let isDir = false;
  try {
    isDir = statSync(resolvedInput).isDirectory();
  } catch {
    // loadModels already reported missing paths.
  }
  return {
    input,
    isDir,
    loaded,
    ...(odm === undefined ? {} : { odm: odm.config, configPath: odm.configPath }),
  };
}

function defaultOut(input: string, isDir: boolean): string {
  if (!isDir) return `${input.replace(/\.ya?ml$/i, '')}.gen.ts`;
  const trimmed = input.replace(/[\\/]+$/, '');
  if (trimmed === '' || trimmed === '.' || trimmed === './models') return 'models.gen.ts';
  return `${trimmed}.gen.ts`;
}

function rejectGenerateFlags(values: Record<string, unknown>, command: string): void {
  for (const flag of [
    'out', 'schema', 'types-only', 'no-register', 'indexes', 'auto-indexes',
    'rules', 'rules-test', 'json-schema', 'openapi', 'fixtures',
    'import-extension', 'watch', 'check', 'force', 'config',
  ]) {
    if (values[flag] !== undefined) throw new Error(`option "--${flag}" is not supported by ${command}`);
  }
}

function hasAnyRulesOrAccess(models: Record<string, { rules?: unknown; access?: unknown; subcollections?: Record<string, any> }>): boolean {
  for (const model of Object.values(models)) {
    if (model.rules !== undefined || model.access !== undefined) return true;
    if (model.subcollections !== undefined && hasAnyRulesOrAccess(model.subcollections)) return true;
  }
  return false;
}

function validateCommand(target: string | undefined): number {
  try {
    const { loaded } = resolveSource(target, 'validate');
    const { config } = loaded;
    const models = Object.values(config.models);
    generateFirestoreIndexes(config);
    if (config.roles !== undefined || hasAnyRulesOrAccess(config.models)) generateFirestoreRules(config);
    const scopes = models.reduce((n, m) => n + Object.keys(m.scopes ?? {}).length, 0);
    const migrations = models.reduce((n, m) => n + (m.migrations?.length ?? 0), 0);
    const seeds = countSeeds(config);
    const extras = [
      scopes > 0 ? `${scopes} scope(s)` : undefined,
      migrations > 0 ? `${migrations} migration(s)` : undefined,
      seeds > 0 ? `${seeds} seed(s)` : undefined,
    ].filter((x): x is string => x !== undefined);
    console.log(`Valid: ${models.length} model(s) from ${loaded.files.length} file(s)${extras.length > 0 ? ` (${extras.join(', ')})` : ''}`);
    return 0;
  } catch (error) {
    report(error);
    return 1;
  }
}

function diffCommand(
  before: string | undefined,
  rest: readonly string[],
  values: Partial<Record<'json' | (typeof DIFF_FLAGS)[number], boolean>>,
): number {
  const [after, ...extra] = rest;
  if (!before?.trim() || !after?.trim()) throw new Error('diff requires <before> and <after> inputs');
  if (extra.length > 0) throw new Error(`unexpected argument "${extra[0]}"`);
  if (values.json && values.markdown) throw new Error('--json and --markdown cannot be combined');

  const beforeLoaded = loadModels(resolveExistingPath(before));
  const afterLoaded = loadModels(resolveExistingPath(after));
  const diff = diffModelsConfig(beforeLoaded.config, afterLoaded.config);
  if (values.json) {
    console.log(JSON.stringify(diff, null, 2));
  } else {
    const format = values.markdown ? 'markdown' : 'text';
    console.log(formatSchemaDiff(diff, { format }));
    if (values['suggest-migrations'] && diff.suggestedMigrationsYaml !== '') {
      const yaml = diff.suggestedMigrationsYaml.trimEnd();
      console.log(values.markdown ? `\n\`\`\`yaml\n${yaml}\n\`\`\`` : `\n${yaml}`);
    }
  }
  // Returned rather than assigned: the binary sets process.exitCode from this value.
  return values['fail-on-breaking'] && diff.hasBreaking ? 1 : 0;
}

function countSeeds(config: LoadedModels['config']): number {
  let n = 0;
  for (const entries of Object.values(config.seeds ?? {})) n += entries.length;
  for (const model of Object.values(config.models)) n += model.seeds?.length ?? 0;
  return n;
}

/** Async-aware entry point: handles `seed`, delegates everything else to {@link runCli}. */
export async function runCliAsync(argv: readonly string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: false,
    });
  } catch {
    return runCli(argv);
  }
  if (parsed.positionals[0] !== 'seed' || parsed.values.help || parsed.values.version) return runCli(argv);
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean' },
        mode: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
    if (positionals.length > 2) throw new Error(`unexpected argument "${positionals[2]}"`);
    const mode = values.mode ?? 'set';
    if (mode !== 'set' && mode !== 'create') throw new Error(`--mode must be "set" or "create", got "${mode}"`);
    const { loaded } = resolveSource(positionals[1], 'seed');
    const result = await seedDatabase(loaded.config, createMemoryAdapter(), { mode });
    const collections = Object.keys(result.collections).length;
    console.log(`Seeded ${result.seeded} document(s) across ${collections} collection(s)`);
    if (!values['dry-run']) {
      console.log('Note: the CLI seeds an in-memory adapter only (validation). To seed live/emulator Firestore, call seedDatabase(config, createAdminAdapter(db)) from code.');
    }
    return 0;
  } catch (error) {
    report(error);
    return 1;
  }
}

/** Runs one CLI invocation and returns its exit code. `argv` excludes the node and script paths. */
export function runCli(argv: readonly string[]): number {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        out: { type: 'string', short: 'o' },
        schema: { type: 'string' },
        'types-only': { type: 'boolean' },
        'no-register': { type: 'boolean' },
        indexes: { type: 'string' },
        'auto-indexes': { type: 'boolean' },
        rules: { type: 'string' },
        'rules-test': { type: 'string' },
        'json-schema': { type: 'string' },
        openapi: { type: 'string' },
        fixtures: { type: 'string' },
        'import-extension': { type: 'string' },
        watch: { type: 'boolean' },
        check: { type: 'boolean' },
        force: { type: 'boolean' },
        config: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        mode: { type: 'string' },
        json: { type: 'boolean' },
        strict: { type: 'boolean' },
        markdown: { type: 'boolean' },
        'fail-on-breaking': { type: 'boolean' },
        'suggest-migrations': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
    const [command, target, ...extra] = positionals;

    if (values.version) {
      console.log(version());
      return 0;
    }
    if (values.help || command === undefined) {
      console.log(USAGE);
      return 0;
    }
    if (command === 'doctor') {
      rejectGenerateFlags(values, 'doctor');
      for (const flag of ['dry-run', 'mode', 'markdown', 'fail-on-breaking', 'suggest-migrations'] as const) {
        if (values[flag] !== undefined) throw new Error(`option "--${flag}" is not supported by doctor`);
      }
      if (extra.length > 0) throw new Error(`unexpected argument "${extra[0]}"`);
      if (target !== undefined && target.trim() === '') throw new Error('input path must not be empty');
      const { input, loaded } = resolveSource(target, 'doctor');
      const reportResult = diagnoseModelsConfig(loaded.config, { sourceFile: input });
      process.stdout.write(formatDoctorReport(reportResult, { format: values.json ? 'json' : 'text' }));
      if (!reportResult.ok) return 1;
      if (values.strict && reportResult.warnings > 0) return 1;
      return 0;
    }
    if (values.strict !== undefined) {
      throw new Error('option "--strict" is only supported by doctor');
    }
    if (values.json !== undefined && command !== 'diff') {
      throw new Error('option "--json" is only supported by diff and doctor');
    }
    if (command === 'introspect') {
      for (const flag of DIFF_FLAGS) {
        if (values[flag] !== undefined) throw new Error(`option "--${flag}" is only supported by diff`);
      }
      for (const flag of [
        'schema', 'types-only', 'no-register', 'indexes', 'auto-indexes',
        'rules', 'rules-test', 'json-schema', 'openapi', 'fixtures',
        'import-extension', 'watch', 'check', 'force', 'config', 'dry-run', 'mode',
      ] as const) {
        if (values[flag] !== undefined) throw new Error(`option "--${flag}" is not supported by introspect`);
      }
      if (extra.length > 0) throw new Error(`unexpected argument "${extra[0]}"`);
      if (target === undefined) throw new Error('introspect requires a JSON sample file path');
      if (values.out !== undefined && values.out.trim() === '') throw new Error('--out path must not be empty');
      const raw = JSON.parse(readFileSync(resolveExistingPath(target), 'utf8')) as Record<string, readonly Record<string, unknown>[]>;
      const yaml = introspectDocuments(raw);
      if (values.out !== undefined) {
        mkdirSync(dirname(values.out), { recursive: true });
        writeFileSync(values.out, yaml);
        console.log(`Generated ${values.out}`);
      } else {
        process.stdout.write(yaml);
      }
      return 0;
    }
    if (command === 'diff') {
      rejectGenerateFlags(values, 'diff');
      for (const flag of ['dry-run', 'mode'] as const) {
        if (values[flag] !== undefined) throw new Error(`option "--${flag}" is not supported by diff`);
      }
      return diffCommand(target, extra, values);
    }
    // The diff options share this parser, so keep other commands rejecting them.
    for (const flag of DIFF_FLAGS) {
      if (values[flag] !== undefined) throw new Error(`option "--${flag}" is only supported by diff`);
    }
    if (extra.length > 0) throw new Error(`unexpected argument "${extra[0]}"`);

    if (command === 'init') {
      const disallowed = [
        'out', 'schema', 'types-only', 'no-register', 'indexes', 'auto-indexes',
        'rules', 'rules-test', 'json-schema', 'openapi', 'fixtures',
        'import-extension', 'watch', 'check', 'dry-run', 'mode',
      ] as const;
      for (const flag of disallowed) {
        if (values[flag] !== undefined) throw new Error(`option "--${flag}" is not supported by init`);
      }
      const file = target ?? 'models.yaml';
      if (file.trim() === '') throw new Error('init path must not be empty');
      const files: [string, string][] = [[file, TEMPLATE]];
      if (values.config) files.push([join(dirname(file), 'odm.config.yaml'), CONFIG_TEMPLATE.replace('schema: models.yaml', `schema: ${basename(file)}`)]);
      for (const [f] of files) {
        if (!values.force && (isSymbolicLink(f) || readIfExists(f) !== undefined)) {
          throw new Error(`${f} already exists (use --force to overwrite)`);
        }
      }
      for (const [f, content] of files) {
        mkdirSync(dirname(f), { recursive: true });
        writeFileSync(f, content);
        console.log(`Created ${f}`);
      }
      return 0;
    }

    if (command === 'validate') {
      rejectGenerateFlags(values, 'validate');
      for (const flag of ['dry-run', 'mode'] as const) {
        if (values[flag] !== undefined) throw new Error(`option "--${flag}" is not supported by validate`);
      }
      return validateCommand(target);
    }
    if (command === 'seed') {
      throw new Error('seed is asynchronous; use runCliAsync (the CLI binary does this automatically)');
    }

    if (command !== 'generate') throw new Error(`unknown command "${command}"\n\n${USAGE}`);
    if (values.force !== undefined) throw new Error('option "--force" is not supported by generate');
    for (const flag of ['config', 'dry-run', 'mode'] as const) {
      if (values[flag] !== undefined) throw new Error(`option "--${flag}" is not supported by generate`);
    }
    if (target !== undefined && target.trim() === '') throw new Error('input path must not be empty');
    const source = resolveSource(target, 'generate');
    const cfg = source.odm;
    const target_ = source.input;
    const typesOnly = values['types-only'] ?? cfg?.typesOnly ?? false;
    if (values['no-register'] && !typesOnly) throw new Error('--no-register requires --types-only');
    const schema = values.schema ?? cfg?.schemaLibrary;
    const { check } = values;
    const indexes = values.indexes ?? cfg?.indexes;
    const autoIndexes = values['auto-indexes'] ?? cfg?.autoIndexes;
    const rules = values.rules ?? cfg?.rules;
    const rulesTest = values['rules-test'] ?? cfg?.rulesTest;
    const jsonSchema = values['json-schema'] ?? cfg?.jsonSchema;
    const openapi = values.openapi ?? cfg?.openapi;
    const fixtures = values.fixtures ?? cfg?.fixtures;
    if (typesOnly && fixtures !== undefined) throw new Error('--types-only and --fixtures cannot be combined');
    if (typesOnly && values.schema !== undefined) throw new Error('--types-only and --schema cannot be combined');
    for (const [flag, value] of [
      ['--out', values.out], ['--indexes', indexes], ['--rules', rules],
      ['--rules-test', rulesTest], ['--json-schema', jsonSchema], ['--openapi', openapi], ['--fixtures', fixtures],
    ] as const) {
      if (value !== undefined && value.trim() === '') throw new Error(`${flag} path must not be empty`);
    }
    const explicitImportExtension = values['import-extension'];
    if (explicitImportExtension !== undefined && !(IMPORT_EXTENSIONS as readonly string[]).includes(explicitImportExtension)) {
      throw new Error(`--import-extension must be "", ".js", or ".ts", got "${explicitImportExtension}"`);
    }
    const importExtension = (explicitImportExtension ?? cfg?.importExtension) as ImportExtension | undefined;
    if (schema !== undefined && schema !== 'zod' && schema !== 'valibot') {
      throw new Error(`--schema must be "zod" or "valibot", got "${schema}"`);
    }
    if (check && values.watch) throw new Error('--check and --watch cannot be combined');
    const out = values.out ?? (typesOnly
      ? cfg?.typesOut ?? (source.isDir ? 'models.d.ts' : `${target_.replace(/\.ya?ml$/i, '')}.d.ts`)
      : cfg?.out ?? defaultOut(target_, source.isDir));
    const loaded = source.loaded;
    const watched = [...loaded.files, ...(source.configPath === undefined ? [] : [source.configPath])];
    assertDistinctOutputs(watched, [out, indexes, rules, rulesTest, jsonSchema, openapi, fixtures]);

    const emit = (file: string, content: string): number => {
      const current = readIfExists(file)?.replace(/\r\n/g, '\n');
      if (check) {
        if (current === content) {
          console.log(`${file} is up to date`);
          return 0;
        }
        console.error(`${file} is ${current === undefined ? 'missing' : 'out of date'}; run generate again`);
        return 1;
      }
      if (current !== content) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
      }
      console.log(`Generated ${file}`);
      return 0;
    };

    const generate = (): number => {
      const config = loadModels(resolveExistingPath(source.input)).config;
      const sourceFile = basename(resolveExistingPath(source.input));
      // Build every output before writing, so a generation error leaves no partial update.
      const code = typesOnly
        ? generateTypeDeclarations(config, { sourceFile, register: !values['no-register'] })
        : generateTypeScript(config, { sourceFile, ...(schema === undefined ? {} : { schema }) });
      const outputs: [file: string, content: string][] = [[out, code]];
      if (indexes !== undefined) {
        outputs.push([indexes, `${JSON.stringify(generateFirestoreIndexes(config, autoIndexes === undefined ? undefined : { autoIndexes }), null, 2)}\n`]);
      }
      if (rules !== undefined) outputs.push([rules, generateFirestoreRules(config, { sourceFile })]);
      if (rulesTest !== undefined) {
        outputs.push([rulesTest, generateRulesTests(config, { sourceFile, ...(rules === undefined ? {} : { rulesPath: rules }) })]);
      }
      if (jsonSchema !== undefined) {
        outputs.push([jsonSchema, `${JSON.stringify(generateJsonSchema(config), null, 2)}\n`]);
      }
      if (openapi !== undefined) {
        outputs.push([openapi, `${JSON.stringify(generateOpenApi(config), null, 2)}\n`]);
      }
      if (fixtures !== undefined) {
        outputs.push([fixtures, generateFixtures(config, {
          sourceFile,
          modelsImportPath: modelsImportPath(out, fixtures, importExtension),
        })]);
      }
      // Visit every output so that --check reports all stale files.
      return Math.max(...outputs.map(([file, content]) => emit(file, content)));
    };

    if (!values.watch) return generate();

    const regenerate = (): void => {
      try {
        generate();
      } catch (error) {
        report(error);
      }
    };
    regenerate();
    // Poll the input path so a save by atomic rename keeps the watch active.
    for (const file of watched) watchFile(file, { interval: 250 }, regenerate);
    const cleanup = (): void => {
      for (const file of watched) unwatchFile(file, regenerate);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    };
    const onSignal = (): void => {
      cleanup();
      process.exit(0);
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    console.log(`Watching ${target_}`);
    return 0;
  } catch (error) {
    report(error);
    return 1;
  }
}

// npm installs `bin` as a symlink, so compare real paths.
function isMainModule(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return realpathSync(script) === realpathSync(self);
  } catch (error) {
    // Fall back to resolved paths if realpath fails (e.g. broken symlink or permission error).
    if (resolve(script) === resolve(self)) return true;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    report(error);
    return false;
  }
}

if (isMainModule()) void runCliAsync(process.argv.slice(2)).then(code => { process.exitCode = code; });
