import {
    AccountUpdate,
    Bool,
    Field,
    MerkleList,
    Provable,
    PublicKey,
    SmartContract,
    Struct,
    TokenId,
    Void,
} from 'o1js';

export {
    assertRollupActions,
    assertRollupField,
    assertRollupFields,
    buildAssertMessage,
    buildInvalidActionMessage,
    checkCondition,
    checkInvalidAction,
    packNumberArray,
    requireCaller,
    updateActionState,
    unpackNumberArray,
};

class RemainingActions extends Struct({ hash: Field, isEmpty: Bool }) {}

function updateActionState(state: Field, action: Field[][]) {
    let actionsHash = AccountUpdate.Actions.hash([...action].reverse());
    return AccountUpdate.Actions.updateSequenceState(state, actionsHash);
}

function packNumberArray(numbers: number[], maxSize: number): Field {
    return Field.fromBits(numbers.map((e) => Field(e).toBits(maxSize)).flat());
}

function unpackNumberArray(packed: Field, maxSize: number): number[] {
    let numbers: number[] = [];
    for (let i = 0; i < 255 / maxSize; i++) {
        numbers.push(
            Number(
                Field.fromBits(
                    packed.toBits().slice(i * maxSize, (i + 1) * maxSize)
                )
            )
        );
    }
    return numbers;
}

function buildAssertMessage(
    circuit: string,
    method: string,
    errorMsg: string
): string {
    return `${circuit}::${method}: ${errorMsg}`;
}

function buildInvalidActionMessage(
    circuit: string,
    method: string,
    errorMsg: string
): string {
    return `${circuit}::${method}: Skipping invalid action: ${errorMsg}`;
}

function checkInvalidAction(flag: Bool, check: Bool, message?: string) {
    Provable.witness(Void, () => {
        if (check.not().toBoolean()) {
            console.info(message || 'Unknown error!');
        }
    });
    return flag.or(check.not());
}

/**
 * Require that `contract` is called by the account at `address`.
 *
 * The caller account MUST restrict its `access` permission, e.g. to
 * `Permissions.proof()`. With the default permissions, anyone can put an
 * unauthorized account update for `address` above the call and pass this check.
 *
 * `contract` also needs an existing account for the caller's token.
 *
 * `prepareCaller()` does both when the caller is deployed.
 */
function requireCaller(
    address: PublicKey,
    contract: SmartContract
): AccountUpdate {
    contract.self.body.mayUseToken = AccountUpdate.MayUseToken.ParentsOwnToken;
    let update = AccountUpdate.create(
        contract.address,
        TokenId.derive(address)
    );
    update.body.mayUseToken = AccountUpdate.MayUseToken.InheritFromParent;
    return update;
}

function checkCondition(condition: Bool, message?: string) {
    Provable.witness(Void, () => {
        if (!condition.toBoolean()) {
            console.error(message || 'Unknown error!');
        }
    });
    return condition;
}

function assertRollupField(
    proofValue: Field,
    stateValue: Field,
    message?: string
) {
    proofValue.assertEquals(
        stateValue,
        (message || '') + ' incorrect initial rollup value'
    );
}

function assertRollupFields(
    proofValue: Array<Field>,
    stateValue: Array<Field>,
    numFields: number,
    message?: string
) {
    for (let i = 0; i < numFields; i++) {
        assertRollupField(proofValue[i], stateValue[i], message);
    }
}

/**
 * Check a rollup proof against the actions dispatched to a contract:
 * - it starts from the current state and makes progress
 * - it ends in a state that is part of the contract's action history
 *
 * The contract itself only goes through the actions *after* the ones covered
 * by the proof, of which there can be up to `MAX_ROLLUP_ACTIONS` (counting
 * account updates that dispatch actions). The proof can cover any number of
 * them, so a larger backlog is processed by a proof that covers more actions.
 *
 * The rollup program MUST prove that `nextActionState` results from applying
 * actions to `initialActionState`, see `updateActionState()`. This is not
 * checked here.
 *
 * @param actions pending actions, starting from `curActionState`
 */
function assertRollupActions(
    proof: {
        initialActionState: Field;
        nextActionState: Field;
    },
    curActionState: Field,
    latestActionState: Field,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    actions: MerkleList<MerkleList<any>>,
    MAX_ROLLUP_ACTIONS: number,
    message?: string
) {
    const { updateSequenceState } = AccountUpdate.Actions;
    const prefix = message || '';
    assertRollupField(proof.initialActionState, curActionState, message);
    proof.nextActionState.assertNotEquals(
        curActionState,
        prefix + ' incorrect next rollup state'
    );

    // The hashes don't have to be constrained: they are only accepted if they
    // connect the proof to the latest action state
    const remaining = Provable.witness(
        Provable.Array(RemainingActions, MAX_ROLLUP_ACTIONS),
        () => {
            // the list is stored in reverse order
            const hashes = [...actions.data.get()]
                .reverse()
                .map(({ element }) => element.hash);
            let actionState = curActionState;
            const covered = hashes.findIndex((hash) => {
                actionState = updateSequenceState(actionState, hash);
                return actionState.equals(proof.nextActionState).toBoolean();
            });
            if (covered === -1)
                throw new Error(prefix + ' incorrect next rollup state');
            const rest = hashes.slice(covered + 1);
            if (rest.length > MAX_ROLLUP_ACTIONS)
                throw new Error(
                    prefix +
                        ` too many remaining actions: ${rest.length} account updates after the proof, maximum is ${MAX_ROLLUP_ACTIONS}`
                );
            return Array.from({ length: MAX_ROLLUP_ACTIONS }, (_, i) => ({
                hash: rest[i] ?? Field(0),
                isEmpty: Bool(i >= rest.length),
            }));
        }
    );

    let actionState = proof.nextActionState;
    for (const { hash, isEmpty } of remaining) {
        actionState = Provable.if(
            isEmpty,
            actionState,
            updateSequenceState(actionState, hash)
        );
    }
    actionState.assertEquals(
        latestActionState,
        prefix + ' incorrect action list'
    );
}
