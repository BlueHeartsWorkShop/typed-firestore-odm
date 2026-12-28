import { mkdirSync, readFileSync, realpathSync, watchFile, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { generateFixtures, generateFirestoreIndexes, generateFirestoreRules, generateTypeScript, parseModelsYaml } from '../codegen';

const USAGE = `Usage: typed-firestore-odm <command>

Commands:
  generate <input>   Generate TypeScript models from a YAML file
    -o, --out <file>     Output file (default: <input>.gen.ts)
    --schema <library>   zod (default) or valibot
    --indexes <file>     Also write Firestore indexes (firestore.indexes.json)
    --rules <path>       Also write Firestore Security Rules
    --fixtures <path>    Also write TypeScript test fixture factories
    --watch              Regenerate when the input changes
    --check              Exit 1 if an output is missing or out of date
  init [path]        Write a starter YAML file (default: models.yaml)
    --force              Overwrite an existing file

Options:
  -h, --help         Show this help
  -v, --version      Show the version`;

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
    subcollections:
      posts:
        fields:
          title: string
          tags: string[] = []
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

function readIfExists(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

const report = (error: unknown): void => console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);

function modelsImportPath(models: string, fixtures: string): string {
  const path = relative(dirname(resolve(fixtures)), resolve(models)).split(sep).join('/')
    .replace(/\.([cm])ts$/i, '.$1js').replace(/\.tsx?$/i, '');
  return path.startsWith('../') ? path : `./${path}`;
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
        indexes: { type: 'string' },
        rules: { type: 'string' },
        fixtures: { type: 'string' },
        watch: { type: 'boolean' },
        check: { type: 'boolean' },
        force: { type: 'boolean' },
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
    if (extra.length > 0) throw new Error(`unexpected argument "${extra[0]}"`);

    if (command === 'init') {
      const file = target ?? 'models.yaml';
      if (!values.force && readIfExists(file) !== undefined) {
        throw new Error(`${file} already exists (use --force to overwrite)`);
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, TEMPLATE);
      console.log(`Created ${file}`);
      return 0;
    }

    if (command !== 'generate') throw new Error(`unknown command "${command}"\n\n${USAGE}`);
    if (target === undefined) throw new Error('generate requires an input file');
    const { schema, check, indexes, rules, fixtures } = values;
    if (schema !== undefined && schema !== 'zod' && schema !== 'valibot') {
      throw new Error(`--schema must be "zod" or "valibot", got "${schema}"`);
    }
    if (check && values.watch) throw new Error('--check and --watch cannot be combined');
    const out = values.out ?? `${target.replace(/\.ya?ml$/i, '')}.gen.ts`;
    const input = resolve(target);
    const paths = new Set<string>();
    for (const file of [out, indexes, rules, fixtures]) {
      if (file === undefined) continue;
      const path = resolve(file);
      if (path === input) throw new Error(`${file} would overwrite the input file`);
      if (paths.has(path)) throw new Error(`output paths must differ: ${file}`);
      paths.add(path);
    }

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
      const config = parseModelsYaml(readFileSync(target, 'utf8'));
      const sourceFile = basename(target);
      // Build every output before writing, so a generation error leaves no partial update.
      const outputs: [file: string, content: string][] = [[out, generateTypeScript(config, {
        sourceFile,
        ...(schema === undefined ? {} : { schema }),
      })]];
      if (indexes !== undefined) outputs.push([indexes, `${JSON.stringify(generateFirestoreIndexes(config), null, 2)}\n`]);
      if (rules !== undefined) outputs.push([rules, generateFirestoreRules(config, { sourceFile })]);
      if (fixtures !== undefined) {
        outputs.push([fixtures, generateFixtures(config, { sourceFile, modelsImportPath: modelsImportPath(out, fixtures) })]);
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
    watchFile(input, { interval: 250 }, regenerate);
    console.log(`Watching ${target}`);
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
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) process.exitCode = runCli(process.argv.slice(2));
