/**
 * Node.js-only helpers, kept out of the main entry so that it works in
 * browsers. Import them from `@auxo-dev/auxo-libs/node`.
 */
import * as fs from 'fs/promises';
import { BabyStepTable } from './ecelgamal/discrete-log.js';

export { ProcessPool } from './processPool.js';
export { prepareBabySteps, loadBabySteps };

/** Generates a baby step table of `numSteps` steps and saves it to `file`. */
async function prepareBabySteps(numSteps: number, file: string) {
    await fs.writeFile(file, BabyStepTable.generate(numSteps).toBytes());
}

async function loadBabySteps(file: string): Promise<BabyStepTable> {
    return BabyStepTable.fromBytes(await fs.readFile(file));
}
