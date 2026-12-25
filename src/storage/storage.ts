import { Field, MerkleTree } from 'o1js';
import { DraftTree, leavesOf, setLeaves } from './trees.js';

export { MerkleStorage, Index, IndexOf, Snapshot, WitnessClass };

/**
 * A class that extends MerkleWitness() of o1js
 */
type WitnessClass = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    new (witness: any): any;
    height: number;
};

type Index = number | bigint | Field;

/**
 * Index of a record: one index for each level.
 * It doesn't need to be an array if there is only one level.
 */
type IndexOf<Levels extends WitnessClass[]> =
    | { [K in keyof Levels]: Index }
    | (Levels extends [WitnessClass] ? Index : never);

type WitnessOf<Levels extends WitnessClass[]> = Levels extends [
    infer Level extends WitnessClass
]
    ? InstanceType<Level>
    : { [K in keyof Levels]: InstanceType<Levels[K]> };

/**
 * Copy of a storage that can be converted to JSON
 */
type Snapshot = {
    root: string;
    // Indexes of all levels are joined by "-"
    leaves: { index: string; leaf: string; record?: unknown }[];
};

const toPath = (index: bigint[]) => index.join('-');

const fromPath = (path: string) =>
    path === '' ? [] : path.split('-').map((e) => BigInt(e));

function compare(a: bigint[], b: bigint[]): number {
    let i = a.findIndex((e, i) => e !== b[i]);
    return i < 0 ? 0 : a[i] < b[i] ? -1 : 1;
}

/**
 * Off-chain copy of records whose Merkle root is stored on-chain.
 *
 * With more than one level, each leaf of a tree is the root of a tree in the
 * next level, and records are in the last level. Trees without any record are
 * not created, so their leaves are zero.
 *
 * @example
 * class KeyWitness extends MerkleWitness(21) {}
 *
 * class KeyStorage extends MerkleStorage<Key, [typeof KeyWitness]> {
 *     constructor() {
 *         super(KeyWitness);
 *     }
 *
 *     calculateLeaf(key: Key) {
 *         return key.hash();
 *     }
 * }
 */
abstract class MerkleStorage<Record, Levels extends WitnessClass[]> {
    private readonly levels: Levels;
    // Trees of each level, by the path of their roots
    private trees: { [path: string]: MerkleTree }[];
    private records: Map<string, Record>;
    // Next index of each tree
    private next: Map<string, bigint>;
    // Changes whenever a leaf is set
    private version = 0;
    private origin?: {
        storage: MerkleStorage<Record, Levels>;
        version: number;
    };
    private isCommitted = false;

    /**
     * @param levels Witness class of each level, starting from the root
     */
    constructor(...levels: Levels) {
        if (levels.length === 0) throw new Error('Missing witness classes');
        this.levels = levels;
        this.trees = levels.map(() => ({}));
        this.trees[0][''] = new MerkleTree(levels[0].height);
        this.records = new Map();
        this.next = new Map();
    }

    /**
     * Hash of a record
     */
    abstract calculateLeaf(record: Record): Field;

    get root(): Field {
        return this.getTree([]).getRoot();
    }

    /**
     * Root of an inner tree
     * @param index Index of its root, starting from the first level
     */
    getRoot(index: Index[] = []): Field {
        return this.getTree(this.toIndex(index)).getRoot();
    }

    /**
     * Get a record, or undefined if only its hash is known
     */
    get(index: IndexOf<Levels>): Record | undefined {
        this.assertUsable();
        return this.records.get(toPath(this.toFullIndex(index)));
    }

    /**
     * Get the hash of a record, zero if it is not set
     */
    getLeaf(index: IndexOf<Levels>): Field {
        this.assertUsable();
        let path = this.toFullIndex(index);
        let last = path.length - 1;
        let tree = this.trees[last][toPath(path.slice(0, last))];
        return tree ? tree.getLeaf(path[last]) : Field(0);
    }

    /**
     * All records that were set, in the order of their indexes
     */
    entries(): { index: bigint[]; leaf: Field; record?: Record }[] {
        this.assertUsable();
        return Object.entries(this.trees[this.levels.length - 1])
            .flatMap(([parent, tree]) =>
                Object.entries(leavesOf(tree)).map(([e, leaf]) => {
                    let index = [...fromPath(parent), BigInt(e)];
                    return {
                        index,
                        leaf,
                        record: this.records.get(toPath(index)),
                    };
                })
            )
            .sort((a, b) => compare(a.index, b.index));
    }

    /**
     * Witness of a record. With more than one level, it is an array with a
     * witness for each level, starting from the root.
     */
    getWitness(index: IndexOf<Levels>): WitnessOf<Levels> {
        let path = this.toFullIndex(index);
        let witnesses = path.map((_, i) =>
            this.getLevelWitness(path.slice(0, i + 1))
        );
        return (
            witnesses.length === 1 ? witnesses[0] : witnesses
        ) as WitnessOf<Levels>;
    }

    /**
     * Witness for only one level: the last one in the index.
     * It is needed to add the first record of an inner tree.
     */
    getLevelWitness(index: Index[]): InstanceType<Levels[number]> {
        let path = this.toIndex(index);
        if (path.length === 0) throw new Error('Incorrect index');
        let tree = this.getTree(path.slice(0, -1));
        return new this.levels[path.length - 1](
            tree.getWitness(path[path.length - 1])
        );
    }

    /**
     * Index after the last one that was set in a tree
     * @param parent Index of the tree, only with more than one level
     */
    getNextIndex(parent: Index[] = []): bigint {
        this.assertUsable();
        let path = this.toIndex(parent);
        if (path.length === this.levels.length)
            throw new Error('Incorrect index');
        return this.next.get(toPath(path)) ?? 0n;
    }

    set(index: IndexOf<Levels>, record: Record) {
        this.setMany([[index, record]]);
    }

    /**
     * Set many records, which is much faster than one by one
     */
    setMany(records: [IndexOf<Levels>, Record][]) {
        this.update(
            records.map(([index, record]) => ({
                index: this.toFullIndex(index),
                leaf: this.calculateLeaf(record),
                record,
            }))
        );
    }

    /**
     * Set a leaf when only the hash of the record is known
     */
    setLeaf(index: IndexOf<Levels>, leaf: Field) {
        this.update([{ index: this.toFullIndex(index), leaf }]);
    }

    /**
     * Add a record after the last one of a tree
     * @param parent Index of the tree, only with more than one level
     * @returns Index of the record in the tree
     */
    append(record: Record, parent: Index[] = []): bigint {
        let next = this.getNextIndex(parent);
        this.set([...parent, next] as IndexOf<Levels>, record);
        return next;
    }

    /**
     * Check that this storage is the same as the on-chain one
     * @param root On-chain state
     */
    assertRoot(root: Field) {
        let actual = this.root.toString();
        if (actual !== root.toString())
            throw new Error(
                `Incorrect storage root: expected ${root}, but got ${actual}`
            );
    }

    /**
     * Try changes without affecting this storage, for example until a
     * transaction is included. Call `commit()` on the draft to keep them, or
     * ignore it to drop them. A draft can have its own drafts.
     *
     * A draft can't be used anymore if this storage changes. Mutable fields
     * that were added by a subclass are shared with the draft.
     */
    draft(): this {
        this.assertUsable();
        let draft: this = Object.assign(
            Object.create(Object.getPrototypeOf(this)),
            this
        );
        draft.origin = { storage: this, version: this.version };
        draft.records = new Map(this.records);
        draft.next = new Map(this.next);
        draft.trees = this.trees.map((trees) =>
            Object.fromEntries(
                Object.entries(trees).map(([path, tree]) => [
                    path,
                    new DraftTree(tree),
                ])
            )
        );
        return draft;
    }

    /**
     * Apply the changes of a draft to the storage that created it.
     * The draft can't be used afterwards.
     */
    commit() {
        this.assertUsable();
        if (!this.origin) throw new Error('This storage is not a draft');
        let { storage } = this.origin;
        this.trees.forEach((trees, level) =>
            Object.entries(trees).forEach(([path, tree]) => {
                if (tree instanceof DraftTree) tree.apply();
                else storage.trees[level][path] = tree;
            })
        );
        storage.records = this.records;
        storage.next = this.next;
        storage.version++;
        this.isCommitted = true;
    }

    /**
     * Create a copy that can be converted to JSON and saved in a database
     * @param encode Convert a record to JSON. Without it, only hashes are saved
     */
    save(encode?: (record: Record) => unknown): Snapshot {
        return {
            root: this.root.toString(),
            leaves: this.entries().map(({ index, leaf, record }) => ({
                index: toPath(index),
                leaf: leaf.toString(),
                ...(encode &&
                    record !== undefined && { record: encode(record) }),
            })),
        };
    }

    /**
     * Restore a saved storage. It must be empty, and doesn't change if the
     * snapshot is incorrect.
     * @param decode Convert JSON to a record, required if records were saved
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load(snapshot: Snapshot, decode?: (json: any) => Record) {
        if (this.entries().length > 0)
            throw new Error('The storage must be empty');
        let draft = this.draft();
        draft.update(
            snapshot.leaves.map(({ index, leaf: value, record: json }) => {
                let path = this.toFullIndex(
                    fromPath(index) as unknown as IndexOf<Levels>
                );
                let leaf = Field(value);
                if (json === undefined) return { index: path, leaf };
                if (!decode) throw new Error('Can not decode records');
                let record = decode(json);
                if (this.calculateLeaf(record).toBigInt() !== leaf.toBigInt())
                    throw new Error(`Incorrect record at index ${index}`);
                return { index: path, leaf, record };
            })
        );
        draft.assertRoot(Field(snapshot.root));
        draft.commit();
    }

    /**
     * Set leaves and update all trees above them
     */
    private update(
        changes: { index: bigint[]; leaf: Field; record?: Record }[]
    ) {
        this.assertUsable();
        if (changes.length === 0) return;
        // Leaves to set in trees of the current level
        let leaves = new Map<string, [bigint[], Field]>();
        for (let { index, leaf, record } of changes) {
            let path = toPath(index);
            leaves.set(path, [index, leaf]);
            if (record === undefined) this.records.delete(path);
            else this.records.set(path, record);
        }
        for (let level = this.levels.length - 1; level >= 0; level--) {
            let groups = new Map<string, [bigint[], [bigint, Field][]]>();
            for (let [index, leaf] of leaves.values()) {
                let parent = index.slice(0, -1);
                let path = toPath(parent);
                let last = index[level];
                let group = groups.get(path);
                if (group) group[1].push([last, leaf]);
                else groups.set(path, [parent, [[last, leaf]]]);
                if (last >= (this.next.get(path) ?? 0n))
                    this.next.set(path, last + 1n);
            }
            leaves = new Map();
            for (let [path, [parent, values]] of groups) {
                let tree = (this.trees[level][path] ??= new MerkleTree(
                    this.levels[level].height
                ));
                setLeaves(tree, values);
                leaves.set(path, [parent, tree.getRoot()]);
            }
        }
        this.version++;
    }

    private getTree(path: bigint[]): MerkleTree {
        this.assertUsable();
        let tree = this.trees[path.length]?.[toPath(path)];
        if (!tree) throw new Error(`No tree at index ${toPath(path)}`);
        return tree;
    }

    private toFullIndex(index: IndexOf<Levels>): bigint[] {
        let path = this.toIndex(
            (Array.isArray(index) ? index : [index]) as Index[]
        );
        if (path.length !== this.levels.length)
            throw new Error(
                `Incorrect index: expected ${this.levels.length} levels`
            );
        return path;
    }

    private toIndex(index: Index[]): bigint[] {
        if (index.length > this.levels.length)
            throw new Error('Incorrect index: too many levels');
        return index.map((e, i) => {
            let value = typeof e === 'object' ? e.toBigInt() : BigInt(e);
            if (value < 0n || value >> BigInt(this.levels[i].height - 1) > 0n)
                throw new Error(`Index ${value} is out of range`);
            return value;
        });
    }

    private assertUsable() {
        if (this.isCommitted)
            throw new Error('This draft was already committed');
        if (!this.origin) return;
        this.origin.storage.assertUsable();
        if (this.origin.storage.version !== this.origin.version)
            throw new Error('The storage changed after this draft was created');
    }
}
