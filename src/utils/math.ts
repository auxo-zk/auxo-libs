import { Bool, Field, Gadgets, Provable } from 'o1js';

export { divExact, fieldXOR, getBitLength };
export { fieldXORWithHint, splitHint };

function getBitLength(N: number): number {
    return N == 0 ? 1 : Math.floor(Math.log2(N)) + 1;
}

function divExact(a: Field, b: Field): Bool {
    b.assertNotEquals(Field(0));
    return a.div(b).lessThanOrEqual(a);
}

/**
 * XOR of the 254-bit representations of two field elements. Fails if one of
 * them does not fit in 254 bits.
 */
function fieldXOR(a: Field, b: Field): Field {
    return fieldXORWithHint(a, b, splitHint);
}

const LOW_BITS = 240n;

/** Splits x into 240 low bits and the remaining high bits */
const splitHint = (x: bigint): [bigint, bigint] => [
    x & ((1n << LOW_BITS) - 1n),
    x >> LOW_BITS,
];

/**
 * @param hint Prover's computation, only replaced to test forged witnesses
 */
function fieldXORWithHint(a: Field, b: Field, hint: typeof splitHint): Field {
    let [aLow, aHigh] = split254(a, hint);
    let [bLow, bHigh] = split254(b, hint);
    // `xor` also proves that its inputs and output fit in 240 and 16 bits
    let low = Gadgets.xor(aLow, bLow, 240);
    let high = Gadgets.xor(aHigh, bHigh, 14);
    return low.add(high.mul(1n << LOW_BITS)).seal();
}

/**
 * The caller must prove that the low part fits in 240 bits and the high part
 * in 16 bits.
 */
function split254(x: Field, hint: typeof splitHint): [Field, Field] {
    if (x.isConstant()) {
        let [low, high] = splitHint(x.toBigInt());
        if (high >= 1n << 14n) throw new Error('Must fit in 254 bits');
        return [Field(low), Field(high)];
    }
    let [low, high] = Provable.witnessFields(2, () => hint(x.toBigInt()));
    // high < 2^16 and 4 * high < 2^16, so high < 2^14. Then the sum is below
    // 2^254, which is less than the field order, so the split is unique
    Gadgets.rangeCheck16(high.mul(4).seal());
    low.add(high.mul(1n << LOW_BITS)).assertEquals(x);
    return [low, high];
}
