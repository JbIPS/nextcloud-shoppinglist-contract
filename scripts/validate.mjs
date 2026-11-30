// Validates every example against its schema: examples/<name>.json against
// schema/<name>.schema.json. Needs ajv@8 (npm install --no-save ajv@8).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

const ajv = new Ajv2020({ allErrors: true, strict: true });
let failed = false;
for (const file of readdirSync(join(root, 'examples')).filter((f) => f.endsWith('.json'))) {
    const name = file.replace(/\.json$/, '');
    const validate = ajv.compile(read(`schema/${name}.schema.json`));
    if (validate(read(`examples/${file}`))) {
        console.log(`ok   examples/${file}`);
    } else {
        failed = true;
        console.error(`FAIL examples/${file}`, validate.errors);
    }
}
process.exit(failed ? 1 : 0);
