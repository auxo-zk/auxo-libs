import {
    AccountUpdate,
    Bool,
    Field,
    Permissions,
    Provable,
    PublicKey,
    SmartContract,
    TokenId,
} from 'o1js';

export {
    callerPermissions,
    initializeAccount,
    lockedPermissions,
    prepareCaller,
    requireState,
    requireStateAt,
};

/**
 * Number of fields in the state of an account
 */
const STATE_SIZE = 32;

/**
 * State only changes by proofs, and permissions can never change
 */
const lockedPermissions = (): Permissions => ({
    ...Permissions.allImpossible(),
    editState: Permissions.proof(),
    editActionState: Permissions.proof(),
    // Required for being read and called by other contracts
    access: Permissions.none(),
    receive: Permissions.none(),
});

/**
 * Permissions of a caller that can never change, see `requireCaller()`.
 * A caller can use others, but `access` MUST be proof and `setPermissions`
 * impossible. Otherwise, anyone or the owner of its key can call the callee
 * without following the caller's rules.
 *
 * With these permissions, plain payments to the caller are rejected.
 */
const callerPermissions = (): Permissions => ({
    ...lockedPermissions(),
    access: Permissions.proof(),
    send: Permissions.proof(),
});

/**
 * Prepare a contract to call another one that uses `requireCaller()`: check and
 * set the caller's permissions, and create the callee's account for the
 * caller's token.
 *
 * Use it in the transaction that deploys the caller, after `caller.deploy()`.
 * It creates 1 account, and needs a signature with the caller's key.
 * @param permissions Permissions of the caller
 */
function prepareCaller(
    caller: SmartContract,
    callee: SmartContract,
    permissions = callerPermissions()
) {
    let isEqual = (a: Permissions['access'], b: Permissions['access']) =>
        (['constant', 'signatureNecessary', 'signatureSufficient'] as const)
            .map((e) => a[e].equals(b[e]).toBoolean())
            .every((e) => e);
    if (
        !isEqual(permissions.access, Permissions.proof()) ||
        !isEqual(permissions.setPermissions, Permissions.impossible())
    )
        throw new Error('Permissions of the caller are not safe!');

    // The caller check needs an account for the caller's token
    let update = AccountUpdate.create(
        callee.address,
        TokenId.derive(caller.address)
    );
    update.body.mayUseToken = AccountUpdate.MayUseToken.ParentsOwnToken;
    caller.self.approve(update);
    caller.account.permissions.set(permissions);
}

/**
 * Set the state and locked permissions of a new account
 * @param values First fields of the state, the others are zero
 */
function initializeAccount(update: AccountUpdate, values: Field[]) {
    update.body.update.appState.forEach((e, i) =>
        AccountUpdate.setValue(e, values[i] ?? Field(0))
    );
    update.account.permissions.set(lockedPermissions());
}

/**
 * Require values in the state of another account from a contract's method,
 * without an additional proof
 * @param values Values by their position in the state, which is a constant
 */
function requireState(address: PublicKey, values: { [index: number]: Field }) {
    let { state } = AccountUpdate.create(address).body.preconditions.account;
    Object.entries(values).forEach(([index, value]) => {
        state[Number(index)] = { isSome: Bool(true), value };
    });
}

/**
 * Require a value in the state of another account, at a variable position
 */
function requireStateAt(address: PublicKey, position: Field, value: Field) {
    let { state } = AccountUpdate.create(address).body.preconditions.account;
    let count = Field(0);
    for (let i = 0; i < STATE_SIZE; i++) {
        let isSome = position.equals(i);
        count = count.add(isSome.toField());
        state[i] = { isSome, value: Provable.if(isSome, value, Field(0)) };
    }
    count.assertEquals(1, 'Invalid state position');
}
