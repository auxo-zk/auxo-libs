import { getMemoryUsage, getProfiler } from './benchmark.js';

describe('getMemoryUsage', () => {
    it('Should return the memory usage in Node.js', () => {
        expect(getMemoryUsage()).toBeGreaterThan(0);
    });

    it('Should not fail in browsers', () => {
        const original = globalThis.process;
        // bundlers either leave `process` undefined or provide a partial one
        for (const value of [undefined, { env: {} }]) {
            let usage;
            Object.defineProperty(globalThis, 'process', {
                value,
                configurable: true,
                writable: true,
            });
            try {
                usage = getMemoryUsage();
            } finally {
                Object.defineProperty(globalThis, 'process', {
                    value: original,
                    configurable: true,
                    writable: true,
                });
            }
            expect(usage).toBeNaN();
        }
    });
});

describe('getProfiler', () => {
    const wait = (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms));

    const createFs = () => {
        let files: Record<string, string> = {};
        return {
            files,
            async appendFile(file: string, data: string) {
                files[file] = (files[file] ?? '') + data;
            },
            async readFile(file: string) {
                return files[file];
            },
        };
    };

    const getRows = (file: string) =>
        file
            .split('\n')
            .filter((e) => e.startsWith('|'))
            .slice(2)
            .map((e) => e.split('|').slice(1, -1));

    it('Should keep every run of a repeated label', async () => {
        let fs = createFs();
        let profiler = getProfiler('test', fs);
        profiler.start('a');
        await wait(20);
        expect(profiler.stop()).toBe(profiler);
        await profiler.measure('b', () => wait(1));
        await profiler.measure('a', () => wait(60));

        let [first, second] = profiler.times.a;
        expect(profiler.times.a.length).toBe(2);
        expect(second.start).toBeGreaterThanOrEqual(first.end as number);
        await profiler.store();
        let file = fs.files['profiler/test.md'];
        expect(file).toContain(
            '| Name | time passed in s | runs | average in s | slowest in s |'
        );
        let seconds = [first, second].map(
            (e) => ((e.end as number) - e.start) / 1000
        );
        let total = seconds[0] + seconds[1];
        let round = (x: number) => String(Math.round(x * 100) / 100);
        let rows = getRows(file);
        expect(rows.map(([name]) => name)).toEqual(['a', 'b']);
        expect(rows[0]).toEqual([
            'a',
            round(total),
            '2',
            round(total / 2),
            round(Math.max(...seconds)),
        ]);
    });

    it('Should measure overlapping steps', async () => {
        let records: string[] = [];
        let profiler = getProfiler('test', createFs(), {
            onRecord: ({ label }) => void records.push(label),
        });
        profiler.start('outer');
        let results = await Promise.all([
            profiler.measure('slow', async () => {
                await wait(80);
                return 1;
            }),
            profiler.measure('fast', async () => {
                await wait(10);
                return 2;
            }),
        ]);
        profiler.stop();
        expect(results).toEqual([1, 2]);
        expect(records).toEqual(['fast', 'slow', 'outer']);
        let { slow, fast, outer } = profiler.times;
        expect(fast[0].start).toBeLessThan(slow[0].end as number);
        expect(fast[0].end as number).toBeLessThan(slow[0].end as number);
        expect(outer[0].end as number).toBeGreaterThanOrEqual(
            slow[0].end as number
        );
    });

    it('Should record a step that throws, and throw the same error', async () => {
        let error = new Error('Failed step');
        let fail = async () => {
            await wait(20);
            throw error;
        };
        let records: { label: string; seconds: number }[] = [];
        let profiler = getProfiler('test', createFs(), {
            onRecord: (entry) => void records.push(entry),
        });
        await expect(profiler.measure('a', fail)).rejects.toBe(error);
        expect(profiler.times.a[0].end).toBeDefined();
        expect(records.length).toBe(1);
        expect(records[0].label).toBe('a');
        expect(records[0].seconds).toBeGreaterThan(0.01);

        // An error of `onRecord` does not hide it
        let failing = getProfiler('test', createFs(), {
            onRecord() {
                throw new Error('Failed record');
            },
        });
        await expect(failing.measure('a', fail)).rejects.toBe(error);
    });

    it('Should wait for onRecord, and throw its errors', async () => {
        let saved: string[] = [];
        let profiler = getProfiler('test', createFs(), {
            async onRecord({ label }) {
                await wait(10);
                if (label === 'bad') throw new Error('Failed record');
                saved.push(label);
            },
        });
        await profiler.measure('a', () => wait(1));
        expect(saved).toEqual(['a']);
        await expect(profiler.measure('bad', () => wait(1))).rejects.toThrow(
            'Failed record'
        );

        profiler.start('b');
        profiler.stop();
        await profiler.store();
        expect(saved).toEqual(['a', 'b']);
        profiler.start('bad');
        profiler.stop();
        await expect(profiler.store()).rejects.toThrow('Failed record');
    });

    it('Should leave out unfinished steps', async () => {
        let fs = createFs();
        let profiler = getProfiler('test', fs);
        await profiler.measure('a', () => wait(1));
        profiler.start('a');
        profiler.start('b');
        await profiler.store();
        let file = fs.files['profiler/test.md'];
        expect(file).not.toContain('NaN');
        expect(getRows(file).map(([name, , runs]) => [name, runs])).toEqual([
            ['a', '1'],
        ]);
    });

    it('Should only stop a step that has started, once', () => {
        let count = 0;
        let profiler = getProfiler('test', createFs(), {
            onRecord: () => void count++,
        });
        expect(() => profiler.stop()).toThrow('No step has started');
        profiler.start('a');
        profiler.stop().stop();
        expect(count).toBe(1);
    });
});
