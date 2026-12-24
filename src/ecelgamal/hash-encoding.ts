import { Field, Group, Provable, Scalar, Struct, ZkProgram } from 'o1js';
import { buildAssertMessage } from '../utils/zkApp.js';
import { ErrorEnum, ZkProgramEnum } from './constants.js';
import { commit, decrypt, encrypt } from './lib.js';

export { createPrograms };
export { Input, DecProof, EncProof, Dec, Enc };
export { InputCom, EncComProof, DecComProof, EncCom, DecCom };

/**
 * Programs that prove the encryption and decryption of `size` values with a
 * single key exchange. `Enc`, `Dec`, `EncCom` and `DecCom` are for one value.
 *
 * Proofs are public and can be submitted again by anyone. Set `context` to a
 * hash of everything that a proof must be bound to, such as the sender and
 * the session, and check it wherever the proof is verified.
 */
function createPrograms(size: number) {
    if (!Number.isInteger(size) || size < 1)
        throw new Error('Size must be a positive integer');

    const Values = Provable.Array(Field, size);

    class Input extends Struct({
        context: Field,
        pubKey: Group,
        c: Values,
        U: Group,
        tag: Field,
    }) {}

    class InputCom extends Struct({
        context: Field,
        pubKey: Group,
        c: Values,
        U: Group,
        tag: Field,
        commitment: Field,
    }) {}

    function proveEncryption(
        name: string,
        input: Input,
        plain: Field[],
        random: Field
    ) {
        let message = buildAssertMessage(name, 'encrypt', ErrorEnum.ENCRYPTION);
        // o1js does not check public inputs
        Input.check(input);
        let { c, U, tag } = encrypt(plain, input.pubKey, random, {
            context: input.context,
        });
        c.forEach((e, i) => e.assertEquals(input.c[i], message));
        U.assertEquals(input.U, message);
        tag.assertEquals(input.tag, message);
    }

    function proveDecryption(
        name: string,
        input: Input,
        plain: Field[],
        prvKey: Scalar
    ) {
        Input.check(input);
        input.pubKey.isZero().assertFalse(ErrorEnum.ZERO_KEY);
        input.pubKey.assertEquals(
            Group.generator.scale(prvKey),
            buildAssertMessage(name, 'decrypt', ErrorEnum.KEY)
        );
        let { m } = decrypt(input, prvKey, { context: input.context });
        m.forEach((e, i) =>
            e.assertEquals(
                plain[i],
                buildAssertMessage(name, 'decrypt', ErrorEnum.DECRYPTION)
            )
        );
    }

    const Enc = ZkProgram({
        name: ZkProgramEnum.ECElGamalEncryption,
        publicInput: Input,
        methods: {
            encrypt: {
                privateInputs: [Values, Field],
                async method(input: Input, plain: Field[], random: Field) {
                    proveEncryption(Enc.name, input, plain, random);
                },
            },
        },
    });

    const Dec = ZkProgram({
        name: ZkProgramEnum.ECElGamalDecryption,
        publicInput: Input,
        methods: {
            decrypt: {
                privateInputs: [Values, Scalar],
                async method(input: Input, plain: Field[], prvKey: Scalar) {
                    proveDecryption(Dec.name, input, plain, prvKey);
                },
            },
        },
    });

    const EncCom = ZkProgram({
        name: ZkProgramEnum.ECElGamalEncryption,
        publicInput: InputCom,
        methods: {
            encrypt: {
                privateInputs: [Values, Field],
                async method(input: InputCom, plain: Field[], random: Field) {
                    proveEncryption(EncCom.name, input, plain, random);
                    input.commitment.assertEquals(
                        commit(plain, random),
                        buildAssertMessage(
                            EncCom.name,
                            'encrypt',
                            ErrorEnum.ENCRYPTION_COMMITMENT
                        )
                    );
                },
            },
        },
    });

    const DecCom = ZkProgram({
        name: ZkProgramEnum.ECElGamalDecryption,
        publicInput: InputCom,
        methods: {
            decrypt: {
                privateInputs: [Values, Scalar, Field],
                async method(
                    input: InputCom,
                    plain: Field[],
                    prvKey: Scalar,
                    random: Field
                ) {
                    proveDecryption(DecCom.name, input, plain, prvKey);
                    input.commitment.assertEquals(
                        commit(plain, random),
                        buildAssertMessage(
                            DecCom.name,
                            'decrypt',
                            ErrorEnum.DECRYPTION_COMMITMENT
                        )
                    );
                },
            },
        },
    });

    return { Input, InputCom, Enc, Dec, EncCom, DecCom };
}

const single = createPrograms(1);
const { Enc, Dec, EncCom, DecCom } = single;

class Input extends single.Input {}
class InputCom extends single.InputCom {}
class EncProof extends ZkProgram.Proof(Enc) {}
class DecProof extends ZkProgram.Proof(Dec) {}
class EncComProof extends ZkProgram.Proof(EncCom) {}
class DecComProof extends ZkProgram.Proof(DecCom) {}
