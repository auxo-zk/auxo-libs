import { Cache, Field, Provable, ZkProgram } from 'o1js';
import { fieldXOR, fieldXORWithHint, splitHint } from './math.js';

const p = Field.ORDER;
const LOW = 1n << 240n;

describe('Field XOR', () => {
    const values = [
        0n,
        1n,
        LOW - 1n,
        LOW,
        (1n << 254n) - 1n,
        Field.random().toBigInt() % (1n << 254n),
        Field.random().toBigInt() % (1n << 254n),
    ];
    const tooLarge = [1n << 254n, p - 1n];

    it('Should be correct inside and outside circuits', async () => {
        for (let a of values)
            for (let b of values) {
                expect(fieldXOR(Field(a), Field(b)).toBigInt()).toEqual(a ^ b);
                await Provable.runAndCheck(() => {
                    let x = Provable.witness(Field, () => Field(a));
                    let y = Provable.witness(Field, () => Field(b));
                    fieldXOR(x, y).assertEquals(Field(a ^ b));
                    fieldXOR(x, Field(b)).assertEquals(Field(a ^ b));
                });
            }
    });

    it('Should reject constants that do not fit in 254 bits', () => {
        for (let a of tooLarge)
            expect(() => fieldXOR(Field(a), Field(0))).toThrow('254 bits');
    });

    it('Should be small', async () => {
        let { rows } = await Provable.constraintSystem(() => {
            let [a, b] = Provable.witnessFields(2, () => [1n, 2n]);
            fieldXOR(a, b);
        });
        expect(rows).toBeLessThan(30);
    });

    // Range checks are only enforced by proofs
    describe('Proofs', () => {
        let hint = splitHint;
        const Xor = ZkProgram({
            name: 'field-xor',
            publicOutput: Field,
            methods: {
                xor: {
                    privateInputs: [Field, Field],
                    async method(a: Field, b: Field) {
                        return {
                            publicOutput: fieldXORWithHint(a, b, (x) =>
                                hint(x)
                            ),
                        };
                    },
                },
            },
        });
        const xor = (a: bigint, b: bigint) => Xor.xor(Field(a), Field(b));

        beforeAll(async () => {
            await Xor.compile({ cache: Cache.None });
        });

        afterEach(() => {
            hint = splitHint;
        });

        it('Should prove the correct result', async () => {
            let [a, b] = [values[4], values[5]];
            let { proof } = await xor(a, b);
            expect(await Xor.verify(proof)).toBe(true);
            expect(proof.publicOutput.toBigInt()).toEqual(a ^ b);
        });

        it('Should reject inputs that do not fit in 254 bits', async () => {
            for (let a of tooLarge) await expect(xor(a, 0n)).rejects.toThrow();
        });

        it('Should reject forged splits', async () => {
            // All of them add up to the input in the field
            let forgeries: (typeof splitHint)[] = [
                // The low part is too large
                (x) => [splitHint(x)[0] + LOW, splitHint(x)[1] - 1n],
                // The high part is negative
                (x) => [splitHint(x)[0] - LOW + p, splitHint(x)[1] + 1n],
                // Another representation of the same field element
                (x) => splitHint(x + p),
            ];
            for (let forgery of forgeries) {
                let a = LOW + 5n;
                let [low, high] = forgery(a);
                expect((low + high * LOW) % p).toEqual(a);
                hint = (x) => (x === a ? forgery(x) : splitHint(x));
                await expect(xor(a, 7n)).rejects.toThrow();
            }
        });
    });
});
