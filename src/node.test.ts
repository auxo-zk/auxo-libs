import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Group } from 'o1js';
import { ECElGamal } from './index.js';
import { loadBabySteps, prepareBabySteps } from './node.js';

describe('Node.js helpers', () => {
    it('Should save and load a baby step table', async () => {
        let dir = await fs.mkdtemp(path.join(os.tmpdir(), 'auxo-libs-'));
        try {
            let file = path.join(dir, 'babySteps.bin');
            await prepareBabySteps(100, file);
            let table = await loadBabySteps(file);
            expect(table.size).toBe(100);
            let value = ECElGamal.Lib.babyStepGiantStep(
                Group.generator.scale(12345n),
                table,
                1n,
                100000n
            );
            expect(value.toBigInt()).toBe(12345n);
        } finally {
            await fs.rm(dir, { recursive: true });
        }
    });
});
