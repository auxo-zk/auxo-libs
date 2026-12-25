import {
    AccountUpdate,
    Bool,
    Field,
    Mina,
    Permissions,
    PrivateKey,
    PublicKey,
    SmartContract,
    State,
    TokenId,
    method,
    state,
} from 'o1js';
import {
    callerPermissions,
    initializeAccount,
    lockedPermissions,
    prepareCaller,
    requireState,
    requireStateAt,
} from './account.js';
import { requireCaller } from './zkApp.js';

const DIGESTS = {
    read: '025f37e7daa530d062d5446d4a2f70be',
    readAt: '7e88fe6de28a568414160b7503b5b0eb',
};

class Callee extends SmartContract {
    @state(PublicKey) caller = State<PublicKey>();
    @state(Field) value = State<Field>();

    @method async protectedSet(value: Field) {
        requireCaller(this.caller.getAndRequireEquals(), this);
        this.value.set(value);
    }
}

class Caller extends SmartContract {
    @method async callProtected(callee: PublicKey, value: Field) {
        await new Callee(callee).protectedSet(value);
    }
}

class Reader extends SmartContract {
    @method async read(address: PublicKey, first: Field, last: Field) {
        requireState(address, { 0: first, 31: last });
    }

    @method async readAt(address: PublicKey, position: Field, value: Field) {
        requireStateAt(address, position, value);
    }
}

describe('Accounts', () => {
    let sender: Mina.TestPublicKey;

    const send = async (f: () => Promise<void>, signers: PrivateKey[] = []) => {
        let tx = await Mina.transaction(sender, f);
        await tx.prove();
        await tx.sign([sender.key, ...signers]).send();
    };

    beforeAll(async () => {
        let network = await Mina.LocalBlockchain({ proofsEnabled: false });
        Mina.setActiveInstance(network);
        sender = network.testAccounts[0];
    });

    describe('State of another account', () => {
        const key = PrivateKey.random();
        const address = key.toPublicKey();
        const values = [...Array(32).keys()].map((i) => Field(100 + i));
        const readerKey = PrivateKey.random();
        const reader = new Reader(readerKey.toPublicKey());

        const create = (key: PrivateKey, values: Field[]) =>
            send(async () => {
                AccountUpdate.fundNewAccount(sender);
                let update = AccountUpdate.createSigned(key.toPublicKey());
                initializeAccount(update, values);
            }, [key]);

        beforeAll(async () => {
            await create(key, values);
            await send(async () => {
                AccountUpdate.fundNewAccount(sender);
                await reader.deploy();
            }, [readerKey]);
        });

        it('Should initialize the state and lock the permissions', async () => {
            let { zkapp, permissions } = Mina.getAccount(address);
            expect(zkapp?.appState).toEqual(values);
            let locked = lockedPermissions();
            expect(permissions.editState).toEqual(locked.editState);
            expect(permissions.access).toEqual(Permissions.none());
            expect(permissions.setPermissions).toEqual(
                Permissions.impossible()
            );

            let other = PrivateKey.random();
            await create(other, [Field(1)]);
            let account = Mina.getAccount(other.toPublicKey());
            expect(account.zkapp?.appState).toEqual(
                values.map((_, i) => Field(i === 0 ? 1 : 0))
            );

            // The owner of the key can not change it again
            await expect(
                send(async () => {
                    let update = AccountUpdate.create(address);
                    update.requireSignature();
                    // The nonce is locked too
                    update.body.incrementNonce = Bool(false);
                    update.body.useFullCommitment = Bool(true);
                    AccountUpdate.setValue(
                        update.body.update.appState[0],
                        Field(1)
                    );
                }, [key])
            ).rejects.toThrow('Update_not_permitted_app_state');
        });

        it('Should require values at constant positions', async () => {
            await send(() => reader.read(address, values[0], values[31]));
            for (let [first, last] of [
                [Field(1), values[31]],
                [values[0], Field(1)],
                [values[31], values[0]],
            ])
                await expect(
                    send(() => reader.read(address, first, last))
                ).rejects.toThrow('Account_app_state');
        });

        it('Should require a value at a variable position', async () => {
            for (let i of [0, 17, 31])
                await send(() => reader.readAt(address, Field(i), values[i]));
        });

        it('Should reject a wrong value or position', async () => {
            for (let [position, value] of [
                [0, values[1]],
                [17, Field(0)],
                [31, values[30]],
            ] as [number, Field][])
                await expect(
                    send(() => reader.readAt(address, Field(position), value))
                ).rejects.toThrow('Account_app_state');
        });

        it('Should reject positions out of range', async () => {
            for (let position of [32, -1])
                for (let value of [Field(0), values[0]])
                    await expect(
                        send(() =>
                            reader.readAt(address, Field(position), value)
                        )
                    ).rejects.toThrow('Invalid state position');
        });
    });

    describe('prepareCaller', () => {
        const create = async (
            prepare: (caller: Caller, callee: Callee) => void,
            newAccounts = 3
        ) => {
            let keys = [PrivateKey.random(), PrivateKey.random()];
            let caller = new Caller(keys[0].toPublicKey());
            let callee = new Callee(keys[1].toPublicKey());
            await send(async () => {
                AccountUpdate.fundNewAccount(sender, newAccounts);
                await caller.deploy();
                await callee.deploy();
                callee.caller.set(caller.address);
                prepare(caller, callee);
            }, keys);
            return { caller, callee, callerKey: keys[0] };
        };

        /**
         * Call from an account update of the caller, without its proof
         */
        const forge = (caller: Caller, callee: Callee, key?: PrivateKey) =>
            send(
                async () => {
                    let parent = AccountUpdate.create(caller.address);
                    if (key) {
                        parent.requireSignature();
                        parent.body.incrementNonce = Bool(false);
                        parent.body.useFullCommitment = Bool(true);
                    }
                    await callee.protectedSet(Field(666));
                    parent.approve(callee.self);
                },
                key ? [key] : []
            );

        it('Should only allow calls from the caller', async () => {
            let { caller, callee, callerKey } = await create((a, b) =>
                prepareCaller(a, b)
            );
            let token = TokenId.derive(caller.address);
            expect(Mina.hasAccount(callee.address, token)).toBe(true);
            let { permissions } = Mina.getAccount(caller.address);
            expect(permissions.access).toEqual(Permissions.proof());
            expect(permissions.setPermissions).toEqual(
                Permissions.impossible()
            );

            await send(() => caller.callProtected(callee.address, Field(1)));
            expect(callee.value.get()).toEqual(Field(1));

            await expect(
                send(() => callee.protectedSet(Field(2)))
            ).rejects.toThrow('Top-level account update');
            for (let key of [undefined, callerKey])
                await expect(forge(caller, callee, key)).rejects.toThrow(
                    'Update_not_permitted_access'
                );
            expect(callee.value.get()).toEqual(Field(1));
        });

        it('Should not let the owner of the key change permissions', async () => {
            let { caller, callerKey } = await create((a, b) =>
                prepareCaller(a, b)
            );
            await expect(
                send(async () => {
                    let update = AccountUpdate.createSigned(caller.address);
                    update.account.permissions.set(Permissions.default());
                }, [callerKey])
            ).rejects.toThrow("Cannot update field 'permissions'");
        });

        it('Should accept other permissions that are safe', async () => {
            let { caller } = await create((a, b) =>
                prepareCaller(a, b, {
                    ...callerPermissions(),
                    incrementNonce: Permissions.proof(),
                })
            );
            let { permissions } = Mina.getAccount(caller.address);
            expect(permissions.incrementNonce).toEqual(Permissions.proof());
        });

        it('Should reject unsafe permissions', async () => {
            let safe = callerPermissions();
            for (let permissions of [
                Permissions.default(),
                { ...safe, access: Permissions.none() },
                { ...safe, access: Permissions.signature() },
                { ...safe, access: Permissions.proofOrSignature() },
                { ...safe, setPermissions: Permissions.signature() },
                { ...safe, setPermissions: Permissions.proof() },
            ])
                await expect(
                    create((a, b) => prepareCaller(a, b, permissions))
                ).rejects.toThrow('Permissions of the caller are not safe');
        });
    });

    // If it changes, verification keys of contracts that use it change too
    it('Should never change the constraints', async () => {
        let methods = await Reader.analyzeMethods();
        expect({
            read: methods.read.digest,
            readAt: methods.readAt.digest,
        }).toEqual(DIGESTS);
    });
});
