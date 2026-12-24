import fs from 'fs/promises';
import { Cache, Field, Group, Mina, Poseidon, Provable, Scalar } from 'o1js';
import * as Utils from '../utils/index.js';
import { Dec, Enc, Input, DecCom, EncCom, InputCom } from './point-encoding.js';
import * as ElgamalLib from './lib.js';
import { ErrorEnum } from './constants.js';

describe('Point Encoding EC ElGamal Encryption', () => {
    const cache = Cache.FileSystem('./caches');
    const proofsEnabled = true;
    const profiler = true
        ? Utils.getProfiler('Homomorphic-EC-ElGamal', fs)
        : undefined;
    const logger = { info: false, error: false };

    const context = Field.random();
    let prvKey: Scalar = Scalar.random();
    let pubKey: Group = Group.generator.scale(prvKey);
    let plains = [Field.from(1), Field.from(2), Field.from(3)];
    let randoms = plains.map(() => Field.random());
    let homoCiphers: { C: Group; R: Group; commitment: Field }[];

    beforeAll(async () => {
        let Local = await Mina.LocalBlockchain({ proofsEnabled: true });
        Mina.setActiveInstance(Local);
    });

    it('Should compile all ZK programs', async () => {
        await Utils.compile(Dec, { cache, proofsEnabled, logger, profiler });
        await Utils.compile(Enc, { cache, proofsEnabled, logger, profiler });
        await Utils.compile(DecCom, { cache, proofsEnabled, logger, profiler });
        await Utils.compile(EncCom, { cache, proofsEnabled, logger, profiler });
    });

    it('Should encrypt successfully', async () => {
        homoCiphers = plains.map((plain, i) =>
            ElgamalLib.homomorphicEncrypt(plain, pubKey, randoms[i])
        );
        for (let i = 0; i < plains.length; i++) {
            let { C, R } = homoCiphers[i];
            let { proof: encryptionProof } = await Utils.prove(
                Enc.name,
                'encrypt',
                async () =>
                    Enc.encrypt(
                        new Input({ context, pubKey, C, R }),
                        plains[i],
                        randoms[i]
                    ),
                { logger, profiler }
            );
            expect(await Enc.verify(encryptionProof)).toBe(true);
        }
    });

    it('Should decrypt successfully', async () => {
        let decipher = ElgamalLib.homomorphicDecrypt(
            homoCiphers,
            prvKey,
            1n,
            10n,
            false,
            Field(0),
            ElgamalLib.BabyStepTable.generate(4)
        );
        let { C, R } = decipher.acc_cipher;
        let m = decipher.acc_plain;
        let { proof: decryptionProof } = await Utils.prove(
            Dec.name,
            'decrypt',
            async () =>
                Dec.decrypt(new Input({ context, pubKey, C, R }), m, prvKey),
            { logger, profiler }
        );
        expect(await Dec.verify(decryptionProof)).toBe(true);
    });

    it('Should bind proofs to their context', async () => {
        let { C, R } = homoCiphers[0];
        let { proof } = await Enc.encrypt(
            new Input({ context, pubKey, C, R }),
            plains[0],
            randoms[0]
        );
        expect(await Enc.verify(proof)).toBe(true);
        proof.publicInput = new Input({
            context: context.add(1),
            pubKey,
            C,
            R,
        });
        expect(await Enc.verify(proof)).toBe(false);
    });

    it('Should prove that an empty sum is 0', async () => {
        let { acc_cipher, acc_plain } = ElgamalLib.homomorphicDecrypt(
            [],
            prvKey,
            1n,
            10n
        );
        expect(acc_plain.toBigInt()).toBe(0n);
        let input = new Input({ context, pubKey, ...acc_cipher });
        let { proof } = await Dec.decrypt(input, acc_plain, prvKey);
        expect(await Dec.verify(proof)).toBe(true);
        await expect(Dec.decrypt(input, Field(1), prvKey)).rejects.toThrow(
            ErrorEnum.DECRYPTION
        );
    });

    it('Should encrypt with commitment successfully', async () => {
        homoCiphers = plains.map((plain, i) =>
            ElgamalLib.homomorphicEncrypt(plain, pubKey, randoms[i], true)
        );
        for (let i = 0; i < plains.length; i++) {
            let { C, R, commitment } = homoCiphers[i];
            let { proof: encryptionProof } = await Utils.prove(
                EncCom.name,
                'encrypt',
                async () =>
                    EncCom.encrypt(
                        new InputCom({ context, pubKey, C, R, commitment }),
                        plains[i],
                        randoms[i]
                    ),
                { logger, profiler }
            );
            expect(await EncCom.verify(encryptionProof)).toBe(true);
        }
    });

    it('Should decrypt with commitment successfully', async () => {
        let r = Field.random();
        let decipher = ElgamalLib.homomorphicDecrypt(
            homoCiphers,
            prvKey,
            1n,
            10n,
            true,
            r
        );
        let { C, R } = decipher.acc_cipher;
        let m = decipher.acc_plain;
        let commitment = decipher.commitment;
        let { proof: decryptionProof } = await Utils.prove(
            DecCom.name,
            'decrypt',
            async () =>
                DecCom.decrypt(
                    new InputCom({ context, pubKey, C, R, commitment }),
                    m,
                    prvKey,
                    r
                ),
            { logger, profiler }
        );
        expect(await DecCom.verify(decryptionProof)).toBe(true);
    });

    it('Should brute force with naive algorithm successfully', async () => {
        let max = Scalar.from(BigInt(10 ** 4));
        let start = performance.now();
        let res = ElgamalLib.bruteForce(
            Group.generator.scale(max.sub(Scalar.from(1))),
            1n,
            max.toBigInt()
        );
        console.log(
            'Execution time: ',
            Math.round(performance.now() - start),
            'ms'
        );
        expect(res.toBigInt()).toBe(max.sub(Scalar.from(1)).toBigInt());
    });

    it('Should brute force with baby step giant algorithm step successfully', async () => {
        let c = 6;
        let start = performance.now();
        let babySteps = ElgamalLib.BabyStepTable.generate(10 ** c);
        console.log(
            'Baby steps generated in',
            Math.round(performance.now() - start),
            'ms'
        );
        // A table of size m covers values up to about (2m)^2
        let max = 4n * 10n ** BigInt(2 * c);
        start = performance.now();
        let res = ElgamalLib.babyStepGiantStep(
            Group.generator.scale(Scalar.from(max - 1n)),
            babySteps,
            1n,
            max
        );
        console.log(
            'Execution time: ',
            Math.round(performance.now() - start),
            'ms'
        );
        expect(res.toBigInt()).toBe(max - 1n);
    });

    // it('Should brute force with pollard kangaroo algorithm successfully', async () => {
    //     let c = 3;
    //     let max = Scalar.from(BigInt(Math.ceil(10 ** c)));
    //     let start = performance.now();
    //     let res = ElgamalLib.pollardKangaroo(
    //         Group.generator.scale(max.mul(max).sub(Scalar.from(1))),
    //         max.mul(max).toBigInt()
    //     );
    //     console.log(
    //         'Execution time: ',
    //         Math.round(performance.now() - start),
    //         'ms'
    //     );
    //     expect(res.toBigInt()).toBe(
    //         max.mul(max).sub(Scalar.from(1)).toBigInt()
    //     );
    // });

    it('Should not decrypt with a key that does not match the public key', async () => {
        let plain = Field(5);
        let b = Scalar.random();
        let C = Group.generator.scale(Scalar.from(5n)).add(pubKey.scale(b));
        let R = Group.generator.scale(b);
        let r = Field.random();

        // Run the circuits' constraints without generating proofs
        let decrypt = (m: Field, key: Scalar) => {
            let commitment = Poseidon.hash([m, r]);
            return {
                dec: () =>
                    Provable.runAndCheck(async () => {
                        await Dec.rawMethods.decrypt(
                            Provable.witness(Input, () => ({
                                context,
                                pubKey,
                                C,
                                R,
                            })),
                            Provable.witness(Field, () => m),
                            Provable.witness(Scalar, () => key)
                        );
                    }),
                decCom: () =>
                    Provable.runAndCheck(async () => {
                        await DecCom.rawMethods.decrypt(
                            Provable.witness(InputCom, () => ({
                                context,
                                pubKey,
                                C,
                                R,
                                commitment,
                            })),
                            Provable.witness(Field, () => m),
                            Provable.witness(Scalar, () => key),
                            Provable.witness(Field, () => r)
                        );
                    }),
            };
        };

        // Knowing b, solve C - key * R = forged * G for the key
        let forged = Field(1000);
        let forgedKey = prvKey.add(Scalar.from(5n - 1000n).div(b));
        expect(
            C.sub(R.scale(forgedKey))
                .equals(Group.generator.scale(forged))
                .toBoolean()
        ).toBe(true);

        let valid = decrypt(plain, prvKey);
        await valid.dec();
        await valid.decCom();

        let invalid = decrypt(forged, forgedKey);
        await expect(invalid.dec()).rejects.toThrow(ErrorEnum.KEY);
        await expect(invalid.decCom()).rejects.toThrow(ErrorEnum.KEY);
    });

    afterAll(async () => {
        if (profiler) await profiler.store();
    });
});
