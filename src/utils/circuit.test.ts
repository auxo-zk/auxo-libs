import { Bool, Field, Group, MerkleTree, Poseidon, Provable } from 'o1js';
import {
    calculateSubtreeRoot,
    getOffset,
    lengthMask,
    maskPoint,
    select,
    selectPoint,
    toCoordinates,
    toPoints,
} from './circuit.js';

const DKG_OFFSET = {
    x: '25544646616513140363214202208515081211401519581628764667837488196319334613602',
    y: '25706751695624675823474943812207934925554757369760297036190622399048609964410',
};

const DIGESTS = {
    lengthMask: '9a8e16eca23704af159aae9a64a425f3',
    maskPoint: '3818faa161f2e6673c91f0c048824dc1',
    select: 'aa36331a007e1438a958c8c0bbccb4e2',
    selectPoint: '6c0da5b7fc0bc798fde562535585478e',
    getOffset: 'ef2b6efec4fed29da64ba326edff3b35',
    calculateSubtreeRoot: '6b1c18e209a4a34e8fd52466c55fb2b7',
};

const SIZE = 4;
const G = Group.generator;
const H = G.add(G);

const witnessField = (x: bigint | number) =>
    Provable.witness(Field, () => Field(x));
const witnessPoint = (x: Group) => Provable.witness(Group, () => x);
const witnessBool = (x: boolean) => Provable.witness(Bool, () => Bool(x));

describe('lengthMask', () => {
    const check = (length: bigint | number, expected?: number[]) =>
        Provable.runAndCheck(() => {
            let mask = lengthMask(witnessField(length), SIZE);
            expected?.forEach((e, i) => mask[i].assertEquals(e));
        });

    /**
     * Replace the mask calculated by the prover
     */
    const checkForged = (length: number, forged: number[]) =>
        Provable.runAndCheck(() => {
            let x = witnessField(length);
            let original = Provable.witness;
            let isReplaced = false;
            Provable.witness = ((type: Provable<Field[]>) => {
                isReplaced = true;
                Provable.witness = original;
                return original(type, () => forged.map((e) => Field(e)));
            }) as typeof original;
            try {
                lengthMask(x, SIZE);
            } finally {
                Provable.witness = original;
            }
            expect(isReplaced).toBe(true);
        });

    it('Should return ones followed by zeros', async () => {
        await check(1, [1, 0, 0, 0]);
        await check(3, [1, 1, 1, 0]);
        await check(SIZE, [1, 1, 1, 1]);
    });

    it('Should reject lengths out of range', async () => {
        for (let length of [0, SIZE + 1, Field.ORDER - 1n])
            await expect(check(length)).rejects.toThrow();
    });

    it('Should reject forged masks', async () => {
        await checkForged(2, [1, 1, 0, 0]);
        for (let forged of [
            [1, 0, 1, 0], // hole
            [0, 1, 1, 0], // does not start at the first position
            [1, 0, 0, 0], // too short
            [1, 1, 1, 0], // too long
            [2, 0, 0, 0], // not 0 or 1
        ])
            await expect(checkForged(2, forged)).rejects.toThrow();
        await expect(checkForged(0, [0, 0, 0, 0])).rejects.toThrow();
    });
});

describe('Points', () => {
    it('Should mask points', async () => {
        await Provable.runAndCheck(() => {
            let point = witnessPoint(G);
            maskPoint(witnessField(1), point).assertEquals(G);
            maskPoint(witnessField(0), point).assertEquals(Group.zero);
        });
    });

    it('Should select fields and points', async () => {
        await Provable.runAndCheck(() => {
            let [a, b] = [witnessPoint(G), witnessPoint(H)];
            let [x, y] = [witnessField(5), witnessField(7)];
            select(witnessBool(true), x, y).assertEquals(5);
            select(witnessBool(false), x, y).assertEquals(7);
            selectPoint(witnessBool(true), a, b).assertEquals(G);
            selectPoint(witnessBool(false), a, b).assertEquals(H);
        });
    });

    it('Should convert points from and to coordinates', () => {
        let coordinates = toCoordinates([G, H]);
        expect(coordinates).toEqual([G.x, G.y, H.x, H.y]);
        expect(toPoints(coordinates)).toEqual([G, H]);
    });

    it('Should return a constant offset for each prefix', () => {
        // Used by deployed contracts, so it can never change
        let offset = getOffset('dkg-sum-offset');
        expect(offset.toJSON()).toEqual(DKG_OFFSET);
        expect(getOffset('dkg-sum-offset')).toBe(offset);
        expect(getOffset('another').equals(offset).toBoolean()).toBe(false);
    });
});

describe('calculateSubtreeRoot', () => {
    it('Should be equal to the root of a Merkle tree', () => {
        for (let count of [1, 2, 3, 5, 8]) {
            let leaves = [...Array(count).keys()].map((i) => Field(i + 1));
            let tree = new MerkleTree(4);
            tree.fill(leaves);
            let { root, empty } = calculateSubtreeRoot(leaves, 3);
            expect(root).toEqual(tree.getRoot());
            expect(empty).toEqual(new MerkleTree(4).getRoot());
        }
    });

    it('Should support another empty leaf', () => {
        let [leaf, empty] = [Field(1), Field(2)];
        expect(calculateSubtreeRoot([leaf], 1, empty)).toEqual({
            root: Poseidon.hash([leaf, empty]),
            empty: Poseidon.hash([empty, empty]),
        });
    });
});

/**
 * Digests of the constraints. If one changes, verification keys of contracts
 * that use the function change too, which needs a new major version.
 */
describe('Constraints', () => {
    const circuits: Record<string, () => void> = {
        lengthMask: () => lengthMask(witnessField(1), SIZE),
        maskPoint: () => maskPoint(witnessField(1), witnessPoint(G)),
        select: () => select(witnessBool(true), witnessField(1), Field(2)),
        selectPoint: () =>
            selectPoint(witnessBool(true), witnessPoint(G), witnessPoint(H)),
        getOffset: () =>
            witnessPoint(G).addNonZero(getOffset('dkg-sum-offset')),
        calculateSubtreeRoot: () =>
            calculateSubtreeRoot([1, 2, 3].map(witnessField), 3),
    };

    it('Should never change', async () => {
        let digests: Record<string, string> = {};
        for (let [name, circuit] of Object.entries(circuits))
            digests[name] = (await Provable.constraintSystem(circuit)).digest;
        expect(digests).toEqual(DIGESTS);
    });
});
