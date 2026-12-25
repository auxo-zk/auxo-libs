import { Field, MerkleTree, Poseidon } from 'o1js';

export { DraftTree, leavesOf, setLeaves };

/**
 * Changes on top of another tree, which stays the same until they are applied.
 * Only changed nodes are stored, so it doesn't copy the other tree.
 */
class DraftTree extends MerkleTree {
    constructor(readonly base: MerkleTree) {
        // Empty nodes are read from the other tree instead of calculated here
        super(1);
        (this as { height: number }).height = base.height;
    }

    getNode(level: number, index: bigint): Field {
        return (
            this.nodes[level]?.[index.toString()] ??
            this.base.getNode(level, index)
        );
    }

    apply() {
        for (let [level, nodes] of Object.entries(this.nodes))
            Object.assign((this.base.nodes[Number(level)] ??= {}), nodes);
    }
}

/**
 * All leaves that were set, including unchanged leaves of a draft
 */
const leavesOf = (tree: MerkleTree): { [index: string]: Field } => ({
    ...(tree instanceof DraftTree ? leavesOf(tree.base) : {}),
    ...tree.nodes[0],
});

/**
 * Set many leaves, calculating each changed node only once
 */
function setLeaves(tree: MerkleTree, leaves: [bigint, Field][]) {
    let setNode = (level: number, index: bigint, value: Field) => {
        (tree.nodes[level] ??= {})[index.toString()] = value;
    };
    leaves.forEach(([index, leaf]) => setNode(0, index, leaf));
    let changed = new Set(leaves.map(([index]) => index));
    for (let level = 1; level < tree.height; level++) {
        changed = new Set([...changed].map((index) => index / 2n));
        for (let index of changed) {
            let left = tree.getNode(level - 1, index * 2n);
            let right = tree.getNode(level - 1, index * 2n + 1n);
            setNode(level, index, Poseidon.hash([left, right]));
        }
    }
}
