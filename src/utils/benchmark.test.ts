import { getMemoryUsage } from './benchmark.js';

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
