import { Group, Scalar } from 'o1js';
import {
    BabyStepTable,
    babyStepGiantStep,
    bruteForce,
    createBabySteps,
    solve,
} from './discrete-log.js';

const P = (v: bigint) => Group.generator.scale(Scalar.from(v));

describe('Discrete logarithm', () => {
    const table = BabyStepTable.generate(1000);

    it('Should brute force values, including 0 and the maximum', () => {
        for (let v of [0n, 1n, 2n, 1023n, 1024n, 1025n, 3000n]) {
            expect(bruteForce(P(v), 1n, 3000n).toBigInt()).toBe(v);
        }
        expect(bruteForce(P(35n), 7n, 70n).toBigInt()).toBe(35n);
        expect(() => bruteForce(P(3001n), 1n, 3000n)).toThrow();
        expect(() => bruteForce(P(36n), 7n, 70n)).toThrow();
    });

    it('Should find values with baby step giant step', () => {
        let max = 10n ** 9n;
        let values = [0n, 1n, 999n, 1000n, 1001n, 2001n, 2002n, max];
        for (let i = 0; i < 20; i++)
            values.push(BigInt(Math.floor(Math.random() * Number(max))));
        for (let v of values) {
            expect(babyStepGiantStep(P(v), table, 1n, max).toBigInt()).toBe(v);
        }
        expect(() => babyStepGiantStep(P(max + 1n), table, 1n, max)).toThrow();
        expect(() => babyStepGiantStep(P(-5n), table, 1n, max)).toThrow();
    });

    it('Should find multiples of step with baby step giant step', () => {
        let step = 1000n;
        let max = 10n ** 12n;
        for (let v of [0n, step, 123456789n * step, max]) {
            expect(babyStepGiantStep(P(v), table, step, max).toBigInt()).toBe(
                v
            );
        }
        expect(() => babyStepGiantStep(P(1500n), table, step, max)).toThrow();
    });

    it('Should serialize baby step tables', () => {
        let bytes = table.toBytes();
        let copy = BabyStepTable.fromBytes(bytes);
        expect(copy.size).toBe(table.size);
        expect(copy.toBytes()).toEqual(bytes);
        expect(
            babyStepGiantStep(P(777777n), copy, 1n, 10n ** 6n).toBigInt()
        ).toBe(777777n);
    });
});

describe('Solving many points', () => {
    const max = 10n ** 6n;
    // Smaller than sqrt(max)
    const table = createBabySteps(300);

    it('Should solve 0, 1 and max', () => {
        let values = [0n, 1n, 299n, 300n, 301n, 601n, max - 1n, max];
        expect(
            solve(values.map(P), table, max).map((v) => v.toBigInt())
        ).toEqual(values);
    });

    it('Should give a clear error for values above max', () => {
        expect(() => solve([P(1n), P(max + 1n), P(5n)], table, max)).toThrow(
            `No value in [0, ${max}] found for point at index 1`
        );
        expect(() => solve([P(max + 1n)], table, max)).toThrow(
            `No value in [0, ${max}] found`
        );
    });

    it('Should handle an empty list and a single point', () => {
        expect(solve([], table, max)).toEqual([]);
        expect(solve([P(123456n)], table, max)[0].toBigInt()).toBe(123456n);
    });

    it('Should find multiples of step', () => {
        let table = createBabySteps(1000);
        expect(
            babyStepGiantStep(P(900000n), table, 10n, 10n ** 6n).toBigInt()
        ).toBe(900000n);
        expect(
            solve(
                [P(0n), P(10n), P(900000n), P(10n ** 6n)],
                table,
                10n ** 6n,
                10n
            ).map((v) => v.toBigInt())
        ).toEqual([0n, 10n, 900000n, 10n ** 6n]);
        expect(() => solve([P(900001n)], table, 10n ** 6n, 10n)).toThrow(
            'that is a multiple of 10'
        );
    });

    it('Should solve 1008 values below 1e10', () => {
        let max = 10n ** 10n;
        let table = createBabySteps(10 ** 6);
        let values = Array.from({ length: 1008 }, (_, i) =>
            i < 8
                ? [
                      0n,
                      1n,
                      max,
                      max - 1n,
                      2000001n,
                      2000000n,
                      1000000n,
                      999999n,
                  ][i]
                : BigInt(Math.floor(Math.random() * Number(max)))
        );
        let start = performance.now();
        let results = solve(values.map(P), table, max);
        console.log(
            `Solved ${values.length} values below 1e10 in`,
            Math.round(performance.now() - start),
            'ms'
        );
        expect(results.map((v) => v.toBigInt())).toEqual(values);
    });
});
