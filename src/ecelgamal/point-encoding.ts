import { Bool, Field, Group, Scalar, Struct, ZkProgram } from 'o1js';
import { buildAssertMessage } from '../utils/zkApp.js';
import { ErrorEnum, ZkProgramEnum } from './constants.js';
import { commit, homomorphicEncrypt, scale } from './lib.js';

export { Input, DecProof, EncProof, Dec, Enc };
export { InputCom, EncCom, DecCom, EncComProof, DecComProof };

export const EMPTY_COMMITMENT = Field(0);
export const PADDING_BIT = Bool(false);

/**
 * Proofs are public and can be submitted again by anyone. Set `context` to a
 * hash of everything that a proof must be bound to, such as the sender and
 * the session, and check it wherever the proof is verified.
 */
class Input extends Struct({
    context: Field,
    pubKey: Group,
    C: Group,
    R: Group,
}) {}

class InputCom extends Struct({
    context: Field,
    pubKey: Group,
    C: Group,
    R: Group,
    commitment: Field,
}) {}

function proveEncryption(
    name: string,
    input: Input,
    plain: Field,
    random: Field
) {
    let message = buildAssertMessage(name, 'encrypt', ErrorEnum.ENCRYPTION);
    // o1js does not check public inputs
    Input.check(input);
    let { C, R } = homomorphicEncrypt(plain, input.pubKey, random);
    C.assertEquals(input.C, message);
    R.assertEquals(input.R, message);
}

function proveDecryption(
    name: string,
    input: Input,
    acc_plain: Field,
    prvKey: Scalar
) {
    Input.check(input);
    input.pubKey.isZero().assertFalse(ErrorEnum.ZERO_KEY);
    input.pubKey.assertEquals(
        Group.generator.scale(prvKey),
        buildAssertMessage(name, 'decrypt', ErrorEnum.KEY)
    );
    // R is zero if nothing was encrypted
    Group.generator
        .scale(acc_plain)
        .assertEquals(
            input.C.sub(scale(input.R, prvKey)),
            buildAssertMessage(name, 'decrypt', ErrorEnum.DECRYPTION)
        );
}

const Enc = ZkProgram({
    name: ZkProgramEnum.AHECElGamalEncryption,
    publicInput: Input,
    methods: {
        encrypt: {
            privateInputs: [Field, Field],
            async method(input: Input, plain: Field, random: Field) {
                proveEncryption(Enc.name, input, plain, random);
            },
        },
    },
});

class EncProof extends ZkProgram.Proof(Enc) {}

const Dec = ZkProgram({
    name: ZkProgramEnum.AHECElGamalDecryption,
    publicInput: Input,
    methods: {
        decrypt: {
            privateInputs: [Field, Scalar],
            async method(input: Input, acc_plain: Field, prvKey: Scalar) {
                proveDecryption(Dec.name, input, acc_plain, prvKey);
            },
        },
    },
});

class DecProof extends ZkProgram.Proof(Dec) {}

const EncCom = ZkProgram({
    name: ZkProgramEnum.AHECElGamalEncryption,
    publicInput: InputCom,
    methods: {
        encrypt: {
            privateInputs: [Field, Field],
            async method(input: InputCom, plain: Field, random: Field) {
                proveEncryption(EncCom.name, input, plain, random);
                input.commitment.assertEquals(
                    commit([plain], random),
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

class EncComProof extends ZkProgram.Proof(EncCom) {}

const DecCom = ZkProgram({
    name: ZkProgramEnum.AHECElGamalDecryption,
    publicInput: InputCom,
    methods: {
        decrypt: {
            privateInputs: [Field, Scalar, Field],
            async method(
                input: InputCom,
                acc_plain: Field,
                prvKey: Scalar,
                random: Field
            ) {
                proveDecryption(DecCom.name, input, acc_plain, prvKey);
                input.commitment.assertEquals(
                    commit([acc_plain], random),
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

class DecComProof extends ZkProgram.Proof(DecCom) {}
