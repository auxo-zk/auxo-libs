import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { ProcessPool } from './node.js';

/**
 * `echo` replies with its process, `fail` with an error, `crash` stops the
 * process, and `crash-once <file>` only if the file does not exist yet
 */
const WORKER = `
const fs = require('fs');
process.on('message', (job) => {
    let [name, file] = job.split(' ');
    if (name === 'fail') return process.send({ error: 'Failed job' });
    if (name === 'crash') return process.exit(1);
    if (name === 'crash-once' && !fs.existsSync(file)) {
        fs.writeFileSync(file, '');
        return process.exit(1);
    }
    setTimeout(() => process.send({ result: name + ' ' + process.pid }), 50);
});
`;

describe('ProcessPool', () => {
    let folder: string;
    let worker: string;
    let pool: ProcessPool;

    beforeAll(async () => {
        folder = await fs.mkdtemp(path.join(os.tmpdir(), 'auxo-libs-'));
        worker = path.join(folder, 'worker.cjs');
        await fs.writeFile(worker, WORKER);
    });

    afterEach(() => pool.stop());

    afterAll(() => fs.rm(folder, { recursive: true }));

    it('Should run more jobs than processes', async () => {
        pool = new ProcessPool(worker, 2);
        let jobs = ['a', 'b', 'c', 'd', 'e'];
        let results = await Promise.all(jobs.map(pool.run));
        expect(results.map((e) => e.split(' ')[0])).toEqual(jobs);
        expect(new Set(results.map((e) => e.split(' ')[1])).size).toBe(2);
    });

    it('Should continue after a job that fails', async () => {
        pool = new ProcessPool(worker, 1);
        let failed = expect(pool.run('fail')).rejects.toThrow('Failed job');
        expect(await pool.run('a')).toMatch(/^a /);
        await failed;
    });

    it('Should run a job again if its process stops', async () => {
        pool = new ProcessPool(worker, 2);
        let file = path.join(folder, 'crashed');
        expect(await pool.run(`crash-once ${file}`)).toMatch(/^crash-once /);
        expect(await pool.run('a')).toMatch(/^a /);
    });

    it('Should reject jobs if all processes have stopped', async () => {
        pool = new ProcessPool(worker, 1);
        let crashed = expect(pool.run('crash')).rejects.toThrow(
            'The worker has stopped'
        );
        await expect(pool.run('a')).rejects.toThrow('No workers are running');
        await crashed;
    });
});
