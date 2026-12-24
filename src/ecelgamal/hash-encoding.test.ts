import fs from 'fs/promises';
import { Cache, Field, Group, Mina, Provable, Scalar } from 'o1js';
import * as Utils from '../utils/index.js';
import {
    Dec,
    DecCom,
    Enc,
    EncCom,
    Input,
    InputCom,
    createPrograms,
} from './hash-encoding.js';
import * as ElgamalLib from './lib.js';
import { ErrorEnum } from './constants.js';

describe('Hash Encoding EC ElGamal Encryption', () => {
    const cache = Cache.FileSystem('./caches');
    const proofsEnabled = true;
    const profiler = Utils.getProfiler('EC-ElGamal', fs);
    const logger = { info: false, error: false };
    const options = { logger, profiler };

    const context = Field.random();
    const prvKey = Scalar.random();
    const pubKey = Group.generator.scale(prvKey);
    const plain = [Field.random()];
    const random = Field.random();

    beforeAll(async () => {
        let Local = await Mina.LocalBlockchain({ proofsEnabled });
        Mina.setActiveInstance(Local);
    });

    afterAll(async () => {
        await profiler.store();
    });

    describe('Library', () => {
        // Field.ORDER - 1 does not fit in 254 bits
        const values = [Field(0), Field(1), Field(Field.ORDER - 1n), plain[0]];
        const cipher = ElgamalLib.encrypt(values, pubKey, random, { context });

        it('Should decrypt any number of values', () => {
            for (let length of [0, 1, 2, 3, 4]) {
                let m = values.slice(0, length);
                let encrypted = ElgamalLib.encrypt(m, pubKey, Field.random());
                expect(ElgamalLib.decrypt(encrypted, prvKey).m).toEqual(m);
            }
            let { m } = ElgamalLib.decrypt(cipher, prvKey, { context });
            expect(m).toEqual(values);
        });

        it('Should use a different pad for each value', () => {
            let { c } = ElgamalLib.encrypt(
                [Field(7), Field(7), Field(7)],
                pubKey,
                random
            );
            expect(new Set(c.map(String)).size).toBe(3);
        });

        it('Should detect a wrong key or context', () => {
            expect(() =>
                ElgamalLib.decrypt(cipher, Scalar.random(), { context })
            ).toThrow(ErrorEnum.TAG);
            expect(() => ElgamalLib.decrypt(cipher, prvKey)).toThrow(
                ErrorEnum.TAG
            );
        });

        it('Should detect a modified ciphertext', () => {
            let { c, U, tag } = cipher;
            for (let changes of [
                { c: [c[0].add(1), ...c.slice(1)] },
                { c: [c[1], c[0], ...c.slice(2)] },
                { c: c.slice(0, 3) },
                { c: [...c, Field(0)] },
                { U: U.add(Group.generator) },
                { tag: tag.add(1) },
            ])
                expect(() =>
                    ElgamalLib.decrypt({ ...cipher, ...changes }, prvKey, {
                        context,
                    })
                ).toThrow(ErrorEnum.TAG);
            // Poseidon ignores trailing zeros within a block
            for (let length of [1, 2, 3]) {
                let short = ElgamalLib.encrypt(
                    values.slice(0, length),
                    pubKey,
                    Field.random()
                );
                expect(() =>
                    ElgamalLib.decrypt(
                        { ...short, c: [...short.c, Field(0)] },
                        prvKey
                    )
                ).toThrow(ErrorEnum.TAG);
            }
        });

        it('Should give the same result inside circuits', async () => {
            await Provable.runAndCheck(() => {
                let encrypted = ElgamalLib.encrypt(
                    values.map((e) => Provable.witness(Field, () => e)),
                    Provable.witness(Group, () => pubKey),
                    Provable.witness(Field, () => random),
                    { context: Provable.witness(Field, () => context) }
                );
                encrypted.c.forEach((e, i) => e.assertEquals(cipher.c[i]));
                encrypted.tag.assertEquals(cipher.tag);
                let { m } = ElgamalLib.decrypt(
                    encrypted,
                    Provable.witness(Scalar, () => prvKey),
                    { context }
                );
                m.forEach((e, i) => e.assertEquals(values[i]));
            });
        });
    });

    describe('Programs', () => {
        it('Should compile all ZK programs', async () => {
            for (let program of [Dec, Enc, DecCom, EncCom])
                await Utils.compile(program, {
                    cache,
                    proofsEnabled,
                    ...options,
                });
        });

        it('Should prove encryption, bound to its context', async () => {
            let cipher = ElgamalLib.encrypt(plain, pubKey, random, { context });
            let input = new Input({ context, pubKey, ...cipher });
            let { proof } = await Utils.prove(
                Enc.name,
                'encrypt',
                async () => Enc.encrypt(input, plain, random),
                options
            );
            expect(await Enc.verify(proof)).toBe(true);
            proof.publicInput = new Input({
                ...input,
                context: context.add(1),
            });
            expect(await Enc.verify(proof)).toBe(false);
        });

        it('Should prove decryption', async () => {
            let cipher = ElgamalLib.encrypt(plain, pubKey, random, { context });
            let { m } = ElgamalLib.decrypt(cipher, prvKey, { context });
            let { proof } = await Utils.prove(
                Dec.name,
                'decrypt',
                async () =>
                    Dec.decrypt(
                        new Input({ context, pubKey, ...cipher }),
                        m,
                        prvKey
                    ),
                options
            );
            expect(await Dec.verify(proof)).toBe(true);
        });

        it('Should prove encryption with commitment', async () => {
            let cipher = ElgamalLib.encrypt(plain, pubKey, random, {
                context,
                isCommitting: true,
            });
            let { proof } = await Utils.prove(
                EncCom.name,
                'encrypt',
                async () =>
                    EncCom.encrypt(
                        new InputCom({ context, pubKey, ...cipher }),
                        plain,
                        random
                    ),
                options
            );
            expect(await EncCom.verify(proof)).toBe(true);
        });

        it('Should prove decryption with commitment', async () => {
            let r = Field.random();
            let cipher = ElgamalLib.encrypt(plain, pubKey, random, { context });
            let { m, commitment } = ElgamalLib.decrypt(cipher, prvKey, {
                context,
                isCommitting: true,
                random: r,
            });
            let { proof } = await Utils.prove(
                DecCom.name,
                'decrypt',
                async () =>
                    DecCom.decrypt(
                        new InputCom({
                            context,
                            pubKey,
                            ...cipher,
                            commitment,
                        }),
                        m,
                        prvKey,
                        r
                    ),
                options
            );
            expect(await DecCom.verify(proof)).toBe(true);
        });

        it('Should prove many values with one key exchange', async () => {
            let size = 8;
            let programs = createPrograms(size);
            let values = [...Array(size)].map(() => Field.random());
            let cipher = ElgamalLib.encrypt(values, pubKey, random, {
                context,
            });
            let input = new programs.Input({ context, pubKey, ...cipher });
            await programs.Enc.compile({ cache });
            let { proof } = await programs.Enc.encrypt(input, values, random);
            expect(await programs.Enc.verify(proof)).toBe(true);

            let rows = async (program: typeof Enc) =>
                (await program.analyzeMethods()).encrypt.rows;
            expect(await rows(programs.Enc)).toBeLessThan(
                2 * (await rows(Enc))
            );
            expect(() => createPrograms(0)).toThrow();
        });
    });

    describe('Constraints', () => {
        const cipher = ElgamalLib.encrypt(plain, pubKey, random, { context });
        const honest = { context, pubKey, ...cipher };

        // Run the circuits' constraints without generating proofs
        const encrypt = (input: Partial<Input>, m = plain, b = random) =>
            Provable.runAndCheck(async () => {
                await Enc.rawMethods.encrypt(
                    Provable.witness(
                        Input,
                        () => new Input({ ...honest, ...input })
                    ),
                    m.map((e) => Provable.witness(Field, () => e)),
                    Provable.witness(Field, () => b)
                );
            });
        const decrypt = (input: Partial<Input>, m = plain, key = prvKey) =>
            Provable.runAndCheck(async () => {
                await Dec.rawMethods.decrypt(
                    Provable.witness(
                        Input,
                        () => new Input({ ...honest, ...input })
                    ),
                    m.map((e) => Provable.witness(Field, () => e)),
                    Provable.witness(Scalar, () => key)
                );
            });

        it('Should reject incorrect statements', async () => {
            await encrypt({});
            await decrypt({});
            for (let changes of [
                { context: Field(0) },
                { c: [cipher.c[0].add(1)] },
                { U: Group.generator },
                { tag: Field(0) },
            ]) {
                await expect(encrypt(changes)).rejects.toThrow();
                await expect(decrypt(changes)).rejects.toThrow();
            }
            await expect(encrypt({}, [Field(1)])).rejects.toThrow(
                ErrorEnum.ENCRYPTION
            );
            await expect(decrypt({}, [Field(1)])).rejects.toThrow(
                ErrorEnum.DECRYPTION
            );
        });

        it('Should reject a key that does not match the public key', async () => {
            await expect(decrypt({}, plain, Scalar.random())).rejects.toThrow(
                ErrorEnum.KEY
            );
        });

        it('Should reject zero points', async () => {
            await expect(encrypt({ pubKey: Group.zero })).rejects.toThrow(
                ErrorEnum.ZERO_KEY
            );
            await expect(encrypt({}, plain, Field(0))).rejects.toThrow(
                ErrorEnum.ZERO_NONCE
            );
            await expect(
                decrypt({ pubKey: Group.zero }, plain, Scalar.from(0))
            ).rejects.toThrow(ErrorEnum.ZERO_KEY);
            await expect(decrypt({ U: Group.zero })).rejects.toThrow(
                ErrorEnum.ZERO_NONCE
            );
        });
    });
});
