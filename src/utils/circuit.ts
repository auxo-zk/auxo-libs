/**
 * Small helpers for circuits. Verification keys of deployed contracts depend on
 * them: any change of their constraints is a breaking change.
 */
import { Bool, Field, Group, Poseidon, Provable } from 'o1js';

export {
    calculateSubtreeRoot,
    getOffset,
    lengthMask,
    maskPoint,
    select,
    selectPoint,
    toCoordinates,
    toPoints,
};

/**
 * Prove 1 <= length <= size, and return `length` ones followed by zeros
 */
function lengthMask(length: Field, size: number): Field[] {
    let mask = Provable.witness(Provable.Array(Field, size), () =>
        [...Array(size).keys()].map((i) =>
            Field(BigInt(i) < length.toBigInt() ? 1 : 0)
        )
    );
    mask.forEach((e, i) => {
        e.assertBool();
        // A zero can not be followed by a one
        if (i > 0) e.mul(Field(1).sub(mask[i - 1])).assertEquals(0);
    });
    mask[0].assertEquals(1);
    mask.reduce((sum, e) => sum.add(e)).assertEquals(length);
    return mask;
}

/**
 * Replace a point by zero if the mask is 0.
 * @param mask MUST be proven to be 0 or 1, for example by `lengthMask()`. This
 * is not checked here, and other values give points that are not on the curve
 */
function maskPoint(mask: Field, point: Group): Group {
    return Group.from(point.x.mul(mask).seal(), point.y.mul(mask).seal());
}

const offsets = new Map<string, Group>();

/**
 * A constant point whose discrete logarithm is unknown. Sums that start from it
 * can not reach zero, which allows cheaper additions with `addNonZero()`.
 * @param prefix Name of the use case, each one has its own point
 */
function getOffset(prefix: string): Group {
    let offset = offsets.get(prefix);
    if (!offset) {
        offset = Poseidon.hashToGroup([
            ...prefix.split('').map((e) => Field(e.charCodeAt(0))),
        ]);
        offsets.set(prefix, offset);
    }
    return offset;
}

/**
 * Points from their coordinates, the inverse of `toCoordinates()`.
 * It does not prove that they are on the curve
 */
const toPoints = (fields: Field[]) =>
    [...Array(fields.length / 2).keys()].map((i) =>
        Group.from(fields[2 * i], fields[2 * i + 1])
    );

const toCoordinates = (points: Group[]) => points.flatMap((e) => [e.x, e.y]);

/**
 * Return `x` if the condition is true, otherwise `y`
 */
const select = (condition: Bool, x: Field, y: Field) =>
    y.add(condition.toField().mul(x.sub(y))).seal();

/**
 * Return `a` if the condition is true, otherwise `b`
 */
const selectPoint = (condition: Bool, a: Group, b: Group) =>
    Group.from(select(condition, a.x, b.x), select(condition, a.y, b.y));

/**
 * Root of a subtree with 2^levels leaves, where missing leaves are zero
 * @param leaves The first leaves, from 1 to 2^levels
 * @param empty Value of missing leaves
 * @returns `empty` is the root of a subtree without leaves
 */
function calculateSubtreeRoot(
    leaves: Field[],
    levels: number,
    empty = Field(0)
) {
    let nodes = leaves;
    for (let i = 0; i < levels; i++) {
        let parents: Field[] = [];
        for (let j = 0; j < nodes.length; j += 2)
            parents.push(Poseidon.hash([nodes[j], nodes[j + 1] ?? empty]));
        nodes = parents;
        empty = Poseidon.hash([empty, empty]);
    }
    return { root: nodes[0], empty };
}
