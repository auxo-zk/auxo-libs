import {
    AccountUpdate,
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
import { deployZkAppsWithToken, getZkApp } from './network.js';
import { requireCaller } from './zkApp.js';

describe('requireCaller', () => {
    class Callee extends SmartContract {
        @state(PublicKey) caller = State<PublicKey>();
        @state(Field) value = State<Field>();

        @method
        async protectedSet(value: Field) {
            requireCaller(this.caller.getAndRequireEquals(), this);
            this.value.set(value);
        }
    }

    class Caller extends SmartContract {
        @method
        async callProtected(callee: PublicKey, value: Field) {
            await new Callee(callee).protectedSet(value);
        }
    }

    const keys = {
        callee: PrivateKey.random(),
        caller: PrivateKey.random(),
        impostor: PrivateKey.random(),
        openCaller: PrivateKey.random(),
        openCallee: PrivateKey.random(),
    };
    const address = (name: keyof typeof keys) => keys[name].toPublicKey();
    const callee = new Callee(address('callee'));
    const openCallee = new Callee(address('openCallee'));
    let sender: Mina.TestPublicKey;

    const send = async (f: () => Promise<void>, signers: PrivateKey[] = []) => {
        const tx = await Mina.transaction(sender, f);
        await tx.prove();
        await tx.sign([sender.key, ...signers]).send();
    };

    const deploy = async (
        contract: SmartContract,
        key: PrivateKey,
        setup: () => void
    ) =>
        send(async () => {
            AccountUpdate.fundNewAccount(sender);
            await contract.deploy();
            setup();
        }, [key]);

    // The callee needs an account for the caller's token
    const createTokenAccount = (
        callerName: 'caller' | 'openCaller',
        calleeName: 'callee' | 'openCallee'
    ) => {
        const zkAppKey = (name: keyof typeof keys) => ({
            privateKey: keys[name],
            publicKey: address(name),
        });
        const token = TokenId.derive(address(callerName));
        return deployZkAppsWithToken(
            [
                {
                    owner: getZkApp(
                        zkAppKey(callerName),
                        new Caller(address(callerName))
                    ),
                    user: getZkApp(
                        zkAppKey(calleeName),
                        new Callee(address(calleeName), token)
                    ),
                },
            ],
            { sender: { privateKey: sender.key, publicKey: sender } },
            true
        );
    };

    beforeAll(async () => {
        const Local = await Mina.LocalBlockchain({ proofsEnabled: true });
        Mina.setActiveInstance(Local);
        sender = Local.testAccounts[0];
        await Callee.compile();
        await Caller.compile();

        const locked = {
            ...Permissions.default(),
            access: Permissions.proofOrSignature(),
        };
        for (const name of ['caller', 'impostor', 'openCaller'] as const) {
            const contract = new Caller(address(name));
            await deploy(contract, keys[name], () => {
                if (name !== 'openCaller')
                    contract.account.permissions.set(locked);
            });
        }
        await deploy(callee, keys.callee, () => {
            callee.caller.set(address('caller'));
        });
        await deploy(openCallee, keys.openCallee, () => {
            openCallee.caller.set(address('openCaller'));
        });
        await createTokenAccount('caller', 'callee');
        await createTokenAccount('openCaller', 'openCallee');
    });

    const callFromForgedParent = (caller: PublicKey, target: Callee) =>
        send(async () => {
            const parent = AccountUpdate.create(caller);
            await target.protectedSet(Field(666));
            parent.approve(target.self);
        });

    it('Should deploy on the token of a caller that restricts access', () => {
        const access = Mina.getAccount(address('caller')).permissions.access;
        expect(access.constant.toBoolean()).toBe(false);
        const token = TokenId.derive(address('caller'));
        expect(Mina.hasAccount(address('callee'), token)).toBe(true);
    });

    it('Should accept the expected caller', async () => {
        await send(() =>
            new Caller(address('caller')).callProtected(
                address('callee'),
                Field(1)
            )
        );
        expect(callee.value.get().toBigInt()).toEqual(1n);
    });

    it('Should reject a direct call', async () => {
        await expect(send(() => callee.protectedSet(Field(2)))).rejects.toThrow(
            'Top-level account update can not use or pass on token permissions'
        );
        expect(callee.value.get().toBigInt()).toEqual(1n);
    });

    it('Should reject another caller', async () => {
        await expect(
            send(() =>
                new Caller(address('impostor')).callProtected(
                    address('callee'),
                    Field(2)
                )
            )
        ).rejects.toThrow('Token_owner_not_caller');
        expect(callee.value.get().toBigInt()).toEqual(1n);
    });

    it('Should reject a forged parent if the caller restricts access', async () => {
        await expect(
            callFromForgedParent(address('caller'), callee)
        ).rejects.toThrow('Update_not_permitted_access');
        expect(callee.value.get().toBigInt()).toEqual(1n);
    });

    // Documents a requirement of `requireCaller`, not a desired behaviour
    it('Does NOT protect if the caller does not restrict access', async () => {
        await callFromForgedParent(address('openCaller'), openCallee);
        expect(openCallee.value.get().toBigInt()).toEqual(666n);
    });
});
