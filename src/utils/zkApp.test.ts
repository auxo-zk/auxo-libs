import {
    AccountUpdate,
    Field,
    MerkleList,
    Mina,
    PrivateKey,
    Provable,
    Reducer,
    SmartContract,
    State,
    Struct,
    method,
    state,
} from 'o1js';
import { assertRollupActions, updateActionState } from './zkApp.js';

const MAX_ACTIONS = 3;

class RollupOutput extends Struct({
    initialActionState: Field,
    nextActionState: Field,
}) {}

describe('assertRollupActions', () => {
    const { Actions } = AccountUpdate;
    const START = Reducer.initialActionState;

    // Same construction as `reducer.getActions()`
    class ActionList extends MerkleList.create(
        Field,
        (hash, action) =>
            Actions.pushEvent({ hash, data: [] }, [action]).hash as Field,
        Actions.empty().hash
    ) {}
    class ActionLists extends MerkleList.create(
        ActionList,
        (hash: Field, actions: ActionList) =>
            Actions.updateSequenceState(hash, actions.hash),
        START
    ) {}

    // One entry per account update, each dispatching one or more actions
    const toLists = (actions: number[][]) =>
        ActionLists.from(
            actions.map((a) => ActionList.from(a.map((e) => Field(e))))
        );
    // The action state after each account update
    const statesOf = (actions: number[][]) => {
        const states = [START];
        for (const a of actions)
            states.push(
                updateActionState(
                    states[states.length - 1],
                    a.map((e) => [Field(e)])
                )
            );
        return states;
    };

    const ACTIONS = [[1], [2, 3], [4]];
    const STATES = statesOf(ACTIONS);
    const check = ({
        initial = STATES[0],
        next = STATES[3],
        current = STATES[0],
        latest = STATES[3],
        actions = ACTIONS,
    } = {}) =>
        Provable.runAndCheck(() => {
            const witness = (f: Field) => Provable.witness(Field, () => f);
            assertRollupActions(
                {
                    initialActionState: witness(initial),
                    nextActionState: witness(next),
                },
                witness(current),
                witness(latest),
                Provable.witness(ActionLists, () => toLists(actions)),
                MAX_ACTIONS,
                'Test::rollup:'
            );
        });

    it('Should accept a rollup of all pending actions', async () => {
        await check();
    });

    it('Should accept a rollup of only the first pending actions', async () => {
        await check({ next: STATES[1] });
        await check({ next: STATES[2] });
    });

    it('Should accept fewer actions than the maximum', async () => {
        await check({
            actions: [[1]],
            next: STATES[1],
            latest: STATES[1],
        });
    });

    it('Should reject a proof starting from another state', async () => {
        await expect(check({ initial: STATES[1] })).rejects.toThrow(
            'Test::rollup: incorrect initial rollup value'
        );
    });

    it('Should reject a proof ending in an unknown state', async () => {
        await expect(check({ next: Field(123) })).rejects.toThrow(
            'incorrect next rollup state'
        );
    });

    it('Should reject a rollup without progress', async () => {
        await expect(check({ next: STATES[0] })).rejects.toThrow(
            'incorrect next rollup state'
        );
        await expect(
            check({ actions: [], next: STATES[0], latest: STATES[0] })
        ).rejects.toThrow('incorrect next rollup state');
    });

    it.each([
        ['omitted', [[1], [2, 3]]],
        ['modified', [[1], [2, 3], [5]]],
        ['reordered', [[1], [4], [2, 3]]],
        ['swapped', [[1], [3, 2], [4]]],
    ])('Should reject %s actions', async (_, actions) => {
        // STATES[1] is reached by every list, so only the list is at fault
        await expect(check({ actions, next: STATES[1] })).rejects.toThrow(
            'incorrect action list'
        );
    });

    describe('with a backlog', () => {
        const actions = [[1], [2], [3], [4], [5], [6]];
        const states = statesOf(actions);
        const checkBacklog = (covered: number) =>
            check({ actions, next: states[covered], latest: states[6] });

        it('Should accept a proof that leaves up to the maximum', async () => {
            await checkBacklog(3);
            await checkBacklog(4);
            await checkBacklog(6);
        });

        it('Should reject a proof that leaves more', async () => {
            await expect(checkBacklog(2)).rejects.toThrow(
                'too many remaining actions: 4 account updates after the proof, maximum is 3'
            );
        });
    });

    it('Should not depend on honest witnesses', async () => {
        // A prover that lies about the pending actions, to pretend that a made
        // up state is part of the history
        const fake = statesOf([[666]])[1];
        await expect(check({ actions: [[666]], next: fake })).rejects.toThrow(
            'incorrect action list'
        );
        await expect(
            check({ actions: [[666], [2, 3], [4]], next: fake })
        ).rejects.toThrow('incorrect action list');
    });
});

describe('assertRollupActions in a contract', () => {
    class Rollup extends SmartContract {
        @state(Field) actionState = State<Field>();

        reducer = Reducer({ actionType: Field });

        @method
        async dispatchTwo(action1: Field, action2: Field) {
            this.reducer.dispatch(action1);
            this.reducer.dispatch(action2);
        }

        @method
        async rollup(output: RollupOutput) {
            const current = this.actionState.getAndRequireEquals();
            const latest = this.account.actionState.getAndRequireEquals();
            assertRollupActions(
                output,
                current,
                latest,
                this.reducer.getActions({ fromActionState: current }),
                1
            );
            this.actionState.set(output.nextActionState);
        }
    }

    it('Should roll up an on-chain backlog in several steps', async () => {
        const Local = await Mina.LocalBlockchain({ proofsEnabled: true });
        Mina.setActiveInstance(Local);
        const sender = Local.testAccounts[0];
        const key = PrivateKey.random();
        const contract = new Rollup(key.toPublicKey());
        const send = async (
            f: () => Promise<void>,
            keys: PrivateKey[] = []
        ) => {
            const tx = await Mina.transaction(sender, f);
            await tx.prove();
            await tx.sign([sender.key, ...keys]).send();
        };

        await Rollup.compile();
        await send(async () => {
            AccountUpdate.fundNewAccount(sender);
            await contract.deploy();
            contract.actionState.set(Reducer.initialActionState);
        }, [key]);
        const states = [Reducer.initialActionState];
        for (const [a, b] of [
            [1, 2],
            [3, 4],
            [5, 6],
        ]) {
            await send(() => contract.dispatchTwo(Field(a), Field(b)));
            states.push(
                updateActionState(states[states.length - 1], [
                    [Field(a)],
                    [Field(b)],
                ])
            );
        }
        expect(contract.account.actionState.get().toBigInt()).toEqual(
            states[3].toBigInt()
        );

        const rollup = (from: number, to: number) =>
            send(() =>
                contract.rollup(
                    new RollupOutput({
                        initialActionState: states[from],
                        nextActionState: states[to],
                    })
                )
            );
        // leaves 2 account updates, but the contract only allows 1
        await expect(rollup(0, 1)).rejects.toThrow('too many remaining');
        await rollup(0, 2);
        await rollup(2, 3);
        expect(contract.actionState.get().toBigInt()).toEqual(
            states[3].toBigInt()
        );
    });
});
