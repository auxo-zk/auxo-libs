import {
    Bool,
    Cache,
    Field,
    Group,
    Provable,
    Scalar,
    Struct,
    ZkProgram,
} from 'o1js';
import { ErrorEnum } from './constants.js';
import * as Lib from './lib.js';
import * as PointEncoding from './point-encoding.js';

/**
 * `Group.scale` does not constrain its result if the point is zero. These
 * tests replace the witnesses of its internal gadget like a dishonest prover
 * would, without changing the circuit.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const p = Field.ORDER;
const mod = (x: bigint) => ((x % p) + p) % p;
const inverse = (x: bigint) =>
    mod(x) === 0n ? 0n : Field(mod(x)).inv().toBigInt();
const value = (x: Field) => x.toBigInt();
const witness = (length: number, compute: () => bigint[]): Field[] =>
    Provable.witness(Provable.Array(Field, length), () =>
        compute().map((e) => Field(mod(e)))
    );

/** What the dishonest prover wants as the multiple of a zero point */
let target: Group | undefined;

/** Same gates as Snarky.group.scaleFastUnpack, in the same order */
function forgedScaleFastUnpack(
    gates: any,
    [, baseX, baseY]: any,
    [, scalar]: any,
    numBits: number
) {
    let x = new Field(baseX).seal();
    let y = new Field(baseY).seal();
    let base = [0, x.value, y.value];
    let isForging = () =>
        target !== undefined && value(x) === 0n && value(y) === 0n;
    let bits = witness(numBits, () => {
        let s = value(new Field(scalar));
        return [...Array(numBits).keys()].map(
            (i) => (s >> BigInt(numBits - 1 - i)) & 1n
        );
    });
    let [sameX, infZ, x21Inv, slope, x2, y2] = witness(6, () => {
        let s = mod(3n * value(x) ** 2n * inverse(2n * value(y)));
        let x2 = mod(s * s - 2n * value(x));
        return [1n, 0n, 0n, s, x2, s * (value(x) - x2) - value(y)];
    });
    gates.ecAdd(
        base,
        base,
        [0, x2.value, y2.value],
        Field(0).value,
        sameX.value,
        slope.value,
        infZ.value,
        x21Inv.value
    );
    let acc = [x2, y2];
    let n = Field(0);
    let rounds: any[] = [];
    for (let start = 0; start < numBits; start += 5) {
        let chunk = bits.slice(start, start + 5);
        let previous = n;
        let accs = [acc];
        let slopes: Field[] = [];
        [n] = witness(1, () => [
            chunk.reduce((sum, e) => 2n * sum + value(e), value(previous)),
        ]);
        chunk.forEach((bit, i) => {
            let [xAcc, yAcc] = acc;
            let [s1, xNext, yNext] = witness(3, () => {
                if (isForging())
                    return start + i === numBits - 1 && target
                        ? [0n, value(target.x), value(target.y)]
                        : [0n, 0n, 0n];
                let sign = 2n * value(bit) - 1n;
                let s1 = mod(
                    (value(yAcc) - value(y) * sign) *
                        inverse(value(xAcc) - value(x))
                );
                let s2 = mod(
                    2n *
                        value(yAcc) *
                        inverse(2n * value(xAcc) + value(x) - s1 * s1) -
                        s1
                );
                let xNext = mod(value(x) + s2 * s2 - s1 * s1);
                return [s1, xNext, (value(xAcc) - xNext) * s2 - value(yAcc)];
            });
            acc = [xNext, yNext];
            accs.push(acc);
            slopes.push(s1);
        });
        rounds.push([
            0,
            [0, ...accs.map(([a, b]) => [0, a.value, b.value])],
            [0, ...chunk.map((e) => e.value)],
            [0, ...slopes.map((e) => e.value)],
            base,
            previous.value,
            n.value,
        ]);
    }
    gates.ecScale([0, ...rounds]);
    n.assertEquals(new Field(scalar));
    return [
        0,
        [0, acc[0].value, acc[1].value],
        [0, ...bits.map((e) => e.value).reverse()],
    ];
}

class Scaling extends Struct({ point: Group, scalar: Scalar }) {}

const Scale = ZkProgram({
    name: 'scale-zero-point',
    publicInput: Scaling,
    publicOutput: Group,
    methods: {
        unsafe: {
            privateInputs: [],
            async method({ point, scalar }: Scaling) {
                return { publicOutput: point.scale(scalar) };
            },
        },
        safe: {
            privateInputs: [],
            async method({ point, scalar }: Scaling) {
                return { publicOutput: Lib.scale(point, scalar) };
            },
        },
    },
});

describe('Zero points', () => {
    const G = Group.generator;
    let group: any;
    let original: any;
    let scalar: Scalar;

    const setForged = (isForged: boolean, gates?: any) => {
        group.scaleFastUnpack = isForged
            ? (P: any, s: any, n: number) =>
                  forgedScaleFastUnpack(gates, P, s, n)
            : original;
    };

    beforeAll(async () => {
        // The result is used directly if the shifted scalar is odd
        do scalar = Scalar.random();
        while (!(scalar.lowBit as Bool).toBoolean());

        let digests = async () => {
            let { unsafe, safe } = await Scale.analyzeMethods();
            return [unsafe.digest, safe.digest];
        };
        let expected = await digests();
        // o1js does not export its internal bindings
        let path = '../../node_modules/o1js/dist/node/bindings.js';
        let { Snarky } = (await import(path)) as any;
        group = Snarky.group;
        original = group.scaleFastUnpack;
        setForged(true, Snarky.gates);
        // The dishonest prover uses exactly the same circuit
        expect(await digests()).toEqual(expected);
        await Scale.compile({ cache: Cache.None });
    });

    afterEach(() => {
        target = undefined;
    });

    afterAll(() => {
        setForged(false);
    });

    it('Should multiply points outside circuits', () => {
        let point = G.scale(Scalar.random());
        expect(Lib.scale(point, scalar)).toEqual(point.scale(scalar));
        expect(Lib.scale(point, Field(3))).toEqual(point.scale(3));
        expect(Lib.scale(Group.zero, scalar)).toEqual(Group.zero);
        expect(Lib.scale(Group.zero, Field(3))).toEqual(Group.zero);
    });

    it('Should prove correct results', async () => {
        for (let point of [G.scale(Scalar.random()), Group.zero]) {
            let { proof } = await Scale.safe(new Scaling({ point, scalar }));
            expect(await Scale.verify(proof)).toBe(true);
            expect(proof.publicOutput).toEqual(Lib.scale(point, scalar));
        }
    });

    it('Should not let a prover choose the multiple of zero', async () => {
        target = G.scale(1000);
        let input = new Scaling({ point: Group.zero, scalar });
        // If this fails, o1js may have fixed `Group.scale`
        let { proof: forged } = await Scale.unsafe(input);
        expect(await Scale.verify(forged)).toBe(true);
        expect(forged.publicOutput).toEqual(target);

        let { proof } = await Scale.safe(input);
        expect(await Scale.verify(proof)).toBe(true);
        expect(proof.publicOutput).toEqual(Group.zero);
    });

    it('Should not decrypt an empty sum to another value', async () => {
        let { Input, Dec, Enc } = PointEncoding;
        let pubKey = G.scale(scalar);
        let C = G.scale(5);
        target = C.sub(G.scale(1000));
        let decrypt = (plain: number, key = pubKey, prvKey = scalar) =>
            Provable.runAndCheck(async () => {
                await Dec.rawMethods.decrypt(
                    Provable.witness(
                        Input,
                        () =>
                            new Input({
                                context: Field(0),
                                pubKey: key,
                                C,
                                R: Group.zero,
                            })
                    ),
                    Provable.witness(Field, () => Field(plain)),
                    Provable.witness(Scalar, () => prvKey)
                );
            });
        await decrypt(5);
        await expect(decrypt(1000)).rejects.toThrow(ErrorEnum.DECRYPTION);
        await expect(decrypt(5, Group.zero, Scalar.from(0))).rejects.toThrow(
            ErrorEnum.ZERO_KEY
        );

        // Encryption for a zero key could contain anything
        let random = Field.random();
        await expect(
            Provable.runAndCheck(async () => {
                await Enc.rawMethods.encrypt(
                    Provable.witness(
                        Input,
                        () =>
                            new Input({
                                context: Field(0),
                                pubKey: Group.zero,
                                C,
                                R: G.scale(random),
                            })
                    ),
                    Provable.witness(Field, () => Field(1)),
                    Provable.witness(Field, () => random)
                );
            })
        ).rejects.toThrow(ErrorEnum.ZERO_KEY);
    });
});
