import { Field, Group, Poseidon, Provable, Scalar, Struct } from 'o1js';
import { ErrorEnum } from './constants.js';
import {
    BabyStepTable,
    babyStepGiantStep,
    bruteForce,
    createBabySteps,
    solve,
} from './discrete-log.js';

export { encrypt, decrypt, commit, scale };
export { homomorphicEncrypt, homomorphicDecrypt };
export { accumulateCiphers };
export {
    BabyStep,
    BabyStepTable,
    bruteForce,
    babyStepGiantStep,
    createBabySteps,
    solve,
    // pollardKangaroo,
};

/**
 * Hashed EC-ElGamal encryption of field elements, for the public key K = kG:
 * - U = bG and V = bK = kU, for a random b
 * - seed = H(context, K, U, V)
 * - c[i] = m[i] + H(seed, i)
 * - tag = H(seed, length, c), which only the correct key and context can reproduce
 *
 * All functions can be used inside and outside circuits.
 */

/** Domain separators: a hash can not be used in place of another */
const PREFIX = {
    SEED: 'auxo-elgamal-seed',
    PAD: 'auxo-elgamal-pad',
    TAG: 'auxo-elgamal-tag',
};

/**
 * Multiplies a point that can be zero.
 *
 * o1js represents zero as (0, 0), which `Group.scale` does not support: it
 * throws outside circuits, and inside circuits the result is NOT constrained,
 * so that a prover can choose it. Always use this function, unless the point
 * is a constant or was proven not to be zero.
 */
function scale(point: Group, scalar: Scalar | Field): Group {
    // No other point of the curve has x = 0
    let isZero = point.isZero();
    let result = Provable.if(isZero, Group, Group.generator, point).scale(
        scalar
    );
    return Provable.if(isZero, Group, Group.zero, result);
}

function assertNotZero(point: Group, message: string) {
    point.isZero().assertFalse(message);
}

/** Hiding commitment of values, if `random` is random */
function commit(m: Field[], random: Field): Field {
    return Poseidon.hash([...m, random]);
}

function deriveSeed(context: Field, pbK: Group, U: Group, V: Group): Field {
    return Poseidon.hashWithPrefix(
        PREFIX.SEED,
        [context, pbK.toFields(), U.toFields(), V.toFields()].flat()
    );
}

function derivePad(seed: Field, index: number): Field {
    return Poseidon.hashWithPrefix(PREFIX.PAD, [seed, Field(index)]);
}

function deriveTag(seed: Field, c: Field[]): Field {
    // Poseidon pads with zeros, so the length must be included
    return Poseidon.hashWithPrefix(PREFIX.TAG, [seed, Field(c.length), ...c]);
}

type Cipher = { c: Field[]; U: Group; tag: Field };

/**
 * Encrypts any number of values with a single key exchange.
 *
 * @param m Values
 * @param pbK Public key of the recipient
 * @param b Nonce. Must be random, secret, and NEVER used again: two
 * encryptions with the same nonce reveal the differences of their values
 * @param options.context Binds the ciphertext to its purpose, for example a
 * hash of the sender and the session. Decryption needs the same context
 * @param options.isCommitting Also returns `commit(m, b)`
 */
function encrypt(
    m: Field[],
    pbK: Group,
    b: Field,
    { context = Field(0), isCommitting = false } = {}
): Cipher & { commitment: Field } {
    assertNotZero(pbK, ErrorEnum.ZERO_KEY);
    let U = Group.generator.scale(b);
    assertNotZero(U, ErrorEnum.ZERO_NONCE);
    let seed = deriveSeed(context, pbK, U, pbK.scale(b));
    let c = m.map((e, i) => e.add(derivePad(seed, i)).seal());
    let tag = deriveTag(seed, c);
    let commitment = isCommitting ? commit(m, b) : Field(0);
    return { c, U, tag, commitment };
}

/**
 * Decrypts values. Fails if the key or the context is not the one used for
 * encryption, or if the ciphertext was modified.
 *
 * @param options.context Context used for encryption
 * @param options.isCommitting Also returns `commit(m, random)`
 */
function decrypt(
    { c, U, tag }: Cipher,
    prvK: Scalar,
    { context = Field(0), isCommitting = false, random = Field(0) } = {}
): { m: Field[]; commitment: Field } {
    assertNotZero(U, ErrorEnum.ZERO_NONCE);
    let pbK = Group.generator.scale(prvK);
    let seed = deriveSeed(context, pbK, U, U.scale(prvK));
    deriveTag(seed, c).assertEquals(tag, ErrorEnum.TAG);
    let m = c.map((e, i) => e.sub(derivePad(seed, i)).seal());
    let commitment = isCommitting ? commit(m, random) : Field(0);
    return { m, commitment };
}

/**
 * Additively homomorphic encryption: C = mG + bK and R = bG. The sum of
 * ciphertexts decrypts to the sum of values.
 *
 * Decryption searches for the value, so it has to be small. Neither this
 * function nor the encryption programs prove that it is: check its range if
 * the sender is not trusted, or the sum could be impossible to decrypt.
 *
 * @param b Nonce. Must be random, secret, and never used again
 */
function homomorphicEncrypt(
    m: Field,
    pbK: Group,
    b: Field,
    isCommitting = false
): { C: Group; R: Group; commitment: Field } {
    assertNotZero(pbK, ErrorEnum.ZERO_KEY);
    let C = Group.generator.scale(m).add(pbK.scale(b));
    let R = Group.generator.scale(b);
    assertNotZero(R, ErrorEnum.ZERO_NONCE);
    let commitment = isCommitting ? commit([m], b) : Field(0);
    return { C, R, commitment };
}

function accumulateCiphers(ciphers: { C: Group; R: Group }[]): {
    C: Group;
    R: Group;
} {
    return ciphers.reduce(
        (acc, cipher) => {
            return { C: acc.C.add(cipher.C), R: acc.R.add(cipher.R) };
        },
        { C: Group.zero, R: Group.zero }
    );
}

class BabyStep extends Struct({
    pointHash: Field,
    scalar: Field,
}) {}

// function pollardKangaroo(point: Group, max = Field.ORDER) {
//     let m = Math.ceil(Math.sqrt(Number(max)));

//     // Create tame kangaroo: Start at mG
//     let tameX = BigInt(m);
//     let tameKangaroo = Group.generator.scale(Field(m));

//     // Create wild kangaroo: Start at P
//     let wildX = 0n;
//     let wildKangaroo = point;

//     const seenTame = new Map<string, bigint>();

//     // Let both kangaroos jump and track their positions
//     while (true) {
//         // Tame kangaroo jumps
//         const stepTame = (tameKangaroo.x.toBigInt() % 10n) + 1n;
//         tameKangaroo = tameKangaroo.add(
//             Group.generator.scale(Field(stepTame))
//         );
//         tameX += stepTame;
//         seenTame.set(tameKangaroo.x.toString(), tameX);

//         // Wild kangaroo jumps
//         const stepWild = (wildKangaroo.x.toBigInt() % 10n) + 1n;
//         wildKangaroo = wildKangaroo.add(
//             Group.generator.scale(Field(stepWild))
//         );
//         wildX += stepWild;

//         // Check if wild kangaroo landed on a point where tame kangaroo has been
//         if (seenTame.has(wildKangaroo.x.toString())) {
//             // If they meet, compute the result
//             // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
//             const tameValue = seenTame.get(wildKangaroo.x.toString())!;
//             return Field(tameValue - wildX); // Return the discovered x
//         }
//     }
// }

/** Decrypts the sum of ciphertexts, which is 0 if there are none */
function homomorphicDecrypt(
    ciphers: { C: Group; R: Group }[],
    prvK: Scalar,
    step: bigint,
    max: bigint,
    isCommitting = false,
    random = Field(0),
    babySteps?: BabyStepTable
): {
    acc_cipher: { C: Group; R: Group };
    acc_plain: Field;
    commitment: Field;
} {
    let acc_cipher = accumulateCiphers(ciphers);
    let M = acc_cipher.C.sub(scale(acc_cipher.R, prvK));
    let acc_plain = babySteps
        ? babyStepGiantStep(M, babySteps, step, max)
        : bruteForce(M, step, max);
    let commitment = isCommitting ? commit([acc_plain], random) : Field(0);
    return { acc_cipher, acc_plain, commitment };
}
