import { Field, MerkleTree, MerkleWitness, Poseidon } from 'o1js';
import { MerkleStorage, Snapshot } from './index.js';

type Leaf = { a: Field; b: Field };
const hash = ({ a, b }: Leaf) => Poseidon.hash([a, b]);
const leaf = (a: number, b = 1): Leaf => ({ a: Field(a), b: Field(b) });
const encode = ({ a, b }: Leaf) => [a.toString(), b.toString()];
const decode = ([a, b]: string[]): Leaf => ({ a: Field(a), b: Field(b) });
const toJSON = (snapshot: Snapshot): Snapshot =>
    JSON.parse(JSON.stringify(snapshot));

class Witness4 extends MerkleWitness(4) {}
class Witness9 extends MerkleWitness(9) {}
class Witness255 extends MerkleWitness(255) {}

class One extends MerkleStorage<Leaf, [typeof Witness9]> {
    constructor() {
        super(Witness9);
    }
    calculateLeaf = hash;
}

class KeyValue extends MerkleStorage<Leaf, [typeof Witness255]> {
    constructor() {
        super(Witness255);
    }
    calculateLeaf = hash;
}

class Two extends MerkleStorage<Leaf, [typeof Witness9, typeof Witness4]> {
    constructor() {
        super(Witness9, Witness4);
    }
    calculateLeaf = hash;
}

class Three extends MerkleStorage<
    Leaf,
    [typeof Witness4, typeof Witness9, typeof Witness4]
> {
    constructor() {
        super(Witness4, Witness9, Witness4);
    }
    calculateLeaf = hash;
}

/**
 * Independent calculation of the root with trees of o1js, one leaf at a time
 */
function calculateRoot(heights: number[], leaves: [bigint[], Field][]): string {
    let build = (level: number, items: [bigint[], Field][]): Field => {
        let tree = new MerkleTree(heights[level]);
        for (let first of new Set(items.map(([index]) => index[level]))) {
            let inner = items.filter(([index]) => index[level] === first);
            tree.setLeaf(
                first,
                level === heights.length - 1
                    ? inner[inner.length - 1][1]
                    : build(level + 1, inner)
            );
        }
        return tree.getRoot();
    };
    return build(0, leaves).toString();
}

// Spread position i over all levels
const kinds = {
    'one level': {
        create: () => new One(),
        heights: [9],
        toIndex: (i: number) => [BigInt(i)],
    },
    'large keys': {
        create: () => new KeyValue(),
        heights: [255],
        // Keys have at most 254 bits
        toIndex: (i: number) => [Poseidon.hash([Field(i)]).toBigInt() >> 1n],
    },
    'two levels': {
        create: () => new Two(),
        heights: [9, 4],
        toIndex: (i: number) => [i >> 2, i % 4].map(BigInt),
    },
    'three levels': {
        create: () => new Three(),
        heights: [4, 9, 4],
        toIndex: (i: number) => [i >> 4, (i >> 2) % 4, i % 4].map(BigInt),
    },
};

describe.each(Object.entries(kinds))('Storage with %s', (_, kind) => {
    let { heights, toIndex } = kind;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let create = kind.create as () => MerkleStorage<Leaf, any>;
    type Values = { [i: number]: number };
    let toRecords = (values: Values): [bigint[], Leaf][] =>
        Object.entries(values).map(([i, e]) => [toIndex(Number(i)), leaf(e)]);
    let build = (values: Values) => {
        let storage = create();
        toRecords(values).forEach(([i, e]) => storage.set(i, e));
        return storage;
    };
    let rootOf = (values: Values) =>
        calculateRoot(
            heights,
            toRecords(values).map(([i, e]) => [i, hash(e)])
        );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let root = (e: MerkleStorage<Leaf, any>) => e.getRoot().toString();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let check = (storage: MerkleStorage<Leaf, any>, values: Values) => {
        expect(root(storage)).toEqual(rootOf(values));
        expect(storage.entries().length).toEqual(Object.keys(values).length);
        for (let [index, value] of toRecords(values)) {
            expect(storage.get(index)).toEqual(value);
            expect(storage.getLeaf(index)).toEqual(hash(value));
            let witnesses = [storage.getWitness(index)].flat();
            expect(witnesses.length).toEqual(heights.length);
            let node = hash(value);
            witnesses.reverse().forEach((e, i) => {
                expect(e.calculateIndex().toBigInt()).toEqual(
                    index[heights.length - 1 - i]
                );
                node = e.calculateRoot(node);
            });
            expect(node.toString()).toEqual(root(storage));
        }
    };

    it('Should set records', () => {
        let values = { 0: 1, 1: 2, 6: 3, 40: 4 };
        check(create(), {});
        let storage = build(values);
        check(storage, values);
        storage.set(toIndex(1), leaf(5));
        check(storage, { ...values, 1: 5 });
        expect(storage.get(toIndex(2))).toBeUndefined();
        expect(storage.getLeaf(toIndex(2)).toString()).toEqual('0');

        let other = create();
        other.set(toIndex(6), leaf(9));
        other.setMany([
            [toIndex(1), leaf(9)],
            ...toRecords({ ...values, 1: 5 }),
        ]);
        check(other, { ...values, 1: 5 });
        expect(other.save(encode)).toEqual(storage.save(encode));
    });

    it('Should set leaves without records', () => {
        let storage = build({ 0: 1, 1: 2 });
        storage.setLeaf(toIndex(1), hash(leaf(3)));
        expect(root(storage)).toEqual(rootOf({ 0: 1, 1: 3 }));
        expect(storage.get(toIndex(1))).toBeUndefined();
    });

    it('Should keep drafts separate until they are committed', () => {
        let values = { 0: 1, 1: 2, 6: 3, 40: 4 };
        let storage = build(values);
        let draft = storage.draft();
        check(draft, values);
        draft.set(toIndex(1), leaf(20));
        draft.set(toIndex(2), leaf(21));
        draft.set(toIndex(50), leaf(22));
        let changed = { ...values, 1: 20, 2: 21, 50: 22 };
        check(draft, changed);
        check(storage, values);

        draft.commit();
        check(storage, changed);
        storage.set(toIndex(60), leaf(5));
        check(storage, { ...changed, 60: 5 });
        expect(() => storage.commit()).toThrow('not a draft');
        for (let use of [
            () => draft.commit(),
            () => draft.root,
            () => draft.get(toIndex(0)),
            () => draft.set(toIndex(0), leaf(1)),
        ])
            expect(use).toThrow('already committed');
    });

    it('Should remove known records in drafts', () => {
        let storage = build({ 0: 1 });
        let draft = storage.draft();
        draft.setLeaf(toIndex(0), Field(7));
        expect(storage.get(toIndex(0))).toEqual(leaf(1));
        draft.commit();
        expect(storage.get(toIndex(0))).toBeUndefined();
        expect(storage.getLeaf(toIndex(0)).toString()).toEqual('7');
    });

    it('Should support drafts of drafts', () => {
        let storage = build({ 0: 1, 5: 2 });
        let first = storage.draft();
        first.set(toIndex(1), leaf(3));
        let second = first.draft();
        second.set(toIndex(1), leaf(4));
        second.set(toIndex(9), leaf(5));
        let dropped = second.draft();
        dropped.set(toIndex(0), leaf(9));

        second.commit();
        check(storage, { 0: 1, 5: 2 });
        check(first, { 0: 1, 1: 4, 5: 2, 9: 5 });
        expect(() => dropped.root).toThrow('already committed');
        first.commit();
        check(storage, { 0: 1, 1: 4, 5: 2, 9: 5 });
    });

    it('Should reject outdated drafts', () => {
        let storage = build({ 0: 1, 5: 2 });
        let [first, second] = [storage.draft(), storage.draft()];
        let nested = second.draft();
        first.set(toIndex(1), leaf(3));
        second.set(toIndex(5), leaf(4));
        first.commit();
        for (let use of [
            () => second.commit(),
            () => second.root,
            () => second.get(toIndex(0)),
            () => second.getLeaf(toIndex(0)),
            () => second.entries(),
            () => second.set(toIndex(0), leaf(5)),
            () => second.getWitness(toIndex(5)),
            () => second.draft(),
            () => second.save(),
            () => nested.root,
        ])
            expect(use).toThrow('changed after this draft');
        check(storage, { 0: 1, 1: 3, 5: 2 });
    });

    it('Should save and restore', () => {
        let values = { 0: 1, 1: 2, 6: 3, 40: 4, 63: 0 };
        let storage = build(values);
        let draft = storage.draft();
        draft.set(toIndex(6), leaf(7));
        for (let [source, expected] of [
            [storage, values],
            [draft, { ...values, 6: 7 }],
            [create(), {}],
        ] as const) {
            let snapshot = toJSON(source.save(encode));
            let restored = create();
            restored.load(snapshot, decode);
            check(restored, expected);
            expect(restored.save(encode)).toEqual(snapshot);
            restored.set(toIndex(3), leaf(8));
            check(restored, { ...expected, 3: 8 });
        }
        // Without records
        let restored = create();
        restored.load(toJSON(storage.save()));
        expect(root(restored)).toEqual(root(storage));
        expect(restored.get(toIndex(0))).toBeUndefined();
    });

    it('Should reject incorrect snapshots without changing', () => {
        let good = toJSON(build({ 0: 1, 1: 2, 6: 3 }).save(encode));
        let storage = create();
        let reject = (change: (e: Snapshot) => void, message: string) => {
            let snapshot = toJSON(good);
            change(snapshot);
            expect(() => storage.load(snapshot, decode)).toThrow(message);
            check(storage, {});
        };
        reject((e) => (e.root = '1'), 'Incorrect storage root');
        reject((e) => e.leaves.pop(), 'Incorrect storage root');
        reject((e) => (e.leaves[0].record = ['5', '1']), 'Incorrect record');
        reject((e) => {
            delete e.leaves[0].record;
            e.leaves[0].leaf = '5';
        }, 'Incorrect storage root');
        reject((e) => (e.leaves[0].index += '-0-0-0'), 'Incorrect index');
        reject((e) => (e.leaves[0].index = ''), 'Incorrect index');
        expect(() => storage.load(good)).toThrow('Can not decode');

        storage.load(good, decode);
        expect(() => storage.load(good, decode)).toThrow('must be empty');
    });

    it('Should check the root', () => {
        let storage = build({ 0: 1 });
        expect(() => storage.assertRoot(storage.root)).not.toThrow();
        expect(() => storage.assertRoot(Field(1))).toThrow(
            'Incorrect storage root'
        );
    });

    it('Should reject invalid indexes', () => {
        let storage = build({ 0: 1 });
        let before = root(storage);
        let zeros = heights.map(() => 0);
        let last = heights.length - 1;
        for (let invalid of [-1n, 1n << BigInt(heights[last] - 1)]) {
            let index = [...zeros.slice(1), invalid];
            for (let use of [
                () => storage.set(index, leaf(1)),
                () =>
                    storage.setMany([
                        [zeros, leaf(2)],
                        [index, leaf(1)],
                    ]),
                () => storage.get(index),
                () => storage.getLeaf(index),
                () => storage.getWitness(index),
            ])
                expect(use).toThrow('out of range');
        }
        for (let index of [[], [...zeros, 0]])
            expect(() => storage.set(index, leaf(1))).toThrow(
                'Incorrect index'
            );
        expect(root(storage)).toEqual(before);
    });
});

describe('Appending', () => {
    it('Should append after the last record', () => {
        let storage = new One();
        expect(storage.append(leaf(1))).toEqual(0n);
        storage.set(4, leaf(2));
        storage.set(Field(2), leaf(3));
        expect(storage.getNextIndex()).toEqual(5n);
        let witness: Witness9 = storage.getWitness(storage.getNextIndex());
        expect(witness.calculateRoot(Field(0))).toEqual(storage.root);

        let draft = storage.draft();
        expect(draft.append(leaf(4))).toEqual(5n);
        expect(storage.getNextIndex()).toEqual(5n);
        draft.commit();
        expect(witness.calculateRoot(hash(leaf(4)))).toEqual(storage.root);
        expect(storage.getNextIndex()).toEqual(6n);

        let restored = new One();
        restored.load(storage.save());
        expect(restored.getNextIndex()).toEqual(6n);
    });

    it('Should append to inner trees', () => {
        let storage = new Two();
        for (let i of [0, 1, 2]) {
            expect(storage.getNextIndex()).toEqual(BigInt(i));
            expect(storage.getNextIndex([i])).toEqual(0n);
            // The first record of an inner tree needs the witness of its root
            let witness = storage.getLevelWitness([i]);
            expect(witness.calculateRoot(Field(0))).toEqual(storage.root);
            expect(() => storage.getWitness([i, 0])).toThrow('No tree');
            expect(storage.append(leaf(1), [i])).toEqual(0n);
            expect(storage.append(leaf(2), [i])).toEqual(1n);
            expect(witness.calculateRoot(storage.getRoot([i]))).toEqual(
                storage.root
            );
        }
        expect(() => storage.append(leaf(1))).toThrow('Incorrect index');
        expect(() => storage.getNextIndex([0, 0])).toThrow('Incorrect index');
    });

    it('Should not append to a full tree', () => {
        class Witness2 extends MerkleWitness(2) {}
        class Small extends MerkleStorage<Leaf, [typeof Witness2]> {
            constructor() {
                super(Witness2);
            }
            calculateLeaf = hash;
        }
        let storage = new Small();
        storage.append(leaf(1));
        storage.append(leaf(2));
        let { root } = storage;
        expect(() => storage.append(leaf(3))).toThrow('out of range');
        expect(storage.root).toEqual(root);
    });
});
