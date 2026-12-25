import {
    AccountUpdate,
    Field,
    MerkleWitness,
    method,
    Mina,
    Poseidon,
    PrivateKey,
    PublicKey,
    SmartContract,
    State,
    state,
} from 'o1js';
import { MerkleStorage } from './index.js';

const HEIGHT = 21;
class UserWitness extends MerkleWitness(HEIGHT) {}
const calculateLeaf = (user: PublicKey) => Poseidon.hash(user.toFields());

class UserStorage extends MerkleStorage<PublicKey, [typeof UserWitness]> {
    constructor() {
        super(UserWitness);
    }

    calculateLeaf(user: PublicKey): Field {
        return calculateLeaf(user);
    }
}

class UserContract extends SmartContract {
    @state(Field) root = State<Field>();
    @state(Field) count = State<Field>();

    init() {
        super.init();
        this.root.set(new UserStorage().root);
    }

    @method
    async register(user: PublicKey, witness: UserWitness) {
        let count = this.count.getAndRequireEquals();
        witness.calculateIndex().assertEquals(count);
        this.root.requireEquals(witness.calculateRoot(Field(0)));
        this.root.set(witness.calculateRoot(calculateLeaf(user)));
        this.count.set(count.add(1));
    }
}

describe('Contract with real proofs', () => {
    it('Should follow on-chain changes', async () => {
        let local = await Mina.LocalBlockchain({ proofsEnabled: true });
        Mina.setActiveInstance(local);
        let [sender, ...users] = local.testAccounts;
        let { privateKey, publicKey } = PrivateKey.randomKeypair();
        await UserContract.compile();
        let contract = new UserContract(publicKey);
        let storage = new UserStorage();
        let send = async (run: () => Promise<void>) => {
            let tx = await Mina.transaction(sender, run);
            await tx.prove();
            await tx.sign([sender.key, privateKey]).send();
        };
        await send(async () => {
            AccountUpdate.fundNewAccount(sender);
            await contract.deploy();
        });
        storage.assertRoot(contract.root.get());

        // Two pending transactions, on top of each other
        let first = storage.draft();
        let witness = first.getWitness(first.getNextIndex());
        first.append(users[0]);
        let second = first.draft();
        let nextWitness = second.getWitness(second.getNextIndex());
        second.append(users[1]);

        await send(() => contract.register(users[0], witness));
        first.assertRoot(contract.root.get());
        expect(() => storage.assertRoot(contract.root.get())).toThrow();
        await send(() => contract.register(users[1], nextWitness));
        second.assertRoot(contract.root.get());

        second.commit();
        first.commit();
        storage.assertRoot(contract.root.get());

        // A dropped draft doesn't affect the storage
        storage.draft().append(users[2]);
        storage.assertRoot(contract.root.get());
        expect(storage.get(1)?.toBase58()).toEqual(users[1].toBase58());
    });
});
