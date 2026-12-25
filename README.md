# Auxo Libs

<p align="center">
    <a href="http://auxo.fund/" target="blank"><img src="https://lh3.googleusercontent.com/u/0/drive-viewer/AKGpihbOeavm7ejNaJLr70jxI0YLtj_KzKk7pzjyfbrBPxKRCmXIhEmhLftyPX_ZgOTdpE_B9uoPmiyP1NhBTIShqW8rtQhusA=w2388-h1376" alt="Auxo Logo" /></a>
</p>

<p align="center">
An On-chain Funding Platform with privacy-preserving features powered by ZKP.
</p>
<p align="center">
    <a href="https://www.npmjs.com/org/auxo-dev" target="_blank"><img src="https://img.shields.io/npm/v/@auxo-dev/auxo-libs.svg" alt="NPM Version" /></a>
    <a href="https://www.npmjs.com/org/auxo-dev" target="_blank"><img src="https://img.shields.io/npm/l/@auxo-dev/auxo-libs.svg" alt="Package License" /></a>
    <a href="https://www.npmjs.com/org/auxo-dev" target="_blank"><img src="https://img.shields.io/npm/dm/@auxo-dev/auxo-libs.svg" alt="NPM Downloads" /></a>
    <a href='https://coveralls.io/github/auxo-zk/auxo-libs?branch=main'><img src='https://coveralls.io/repos/github/auxo-zk/auxo-libs/badge.svg?branch=main' alt='Coverage Status' /></a>
    <a href="https://twitter.com/AuxoZk" target="_blank"><img src="https://img.shields.io/twitter/follow/AuxoZk.svg?style=social&label=Follow"></a>
</p>

## Description

This library provides shared resources for our packages, such as custom provable data structures, utility and helper functions...

## Features

1. **Bit255**: Custom provable data structure for storing a 255-bit string.

2. **IpfsHash**: Custom provable data structure for storing CID (v1) of files stored on IPFS.

3. **DynamicArray**: Custom provable data structure for dynamic-length arrays with different provable type: Bool, Bit255, Field, Group, PublicKey, Scalar.

4. **ECElGamal**: EC-ElGamal encryption, with ZK programs that prove correct encryption and decryption. `HashEncoding` encrypts any field elements, `PointEncoding` is additively homomorphic for small values, and `Lib` has the functions to use inside or outside circuits.

5. **MerkleStorage**: Off-chain Merkle storage with any number of levels, drafts, saving and restoring.

6. **Utils**: Services can request to use generated keys for their use cases.

-   Benchmark
-   Mina account's config
-   Network interaction
-   zkApp's helpers
-   Permissions and state of other accounts
-   Circuit helpers

7. **ProcessPool**: Run jobs, such as proofs, in parallel processes (Node.js only).

## Encryption

```ts
import { Field, Poseidon } from 'o1js';
import { ECElGamal } from '@auxo-dev/auxo-libs';

const { Lib, HashEncoding } = ECElGamal;
const context = Poseidon.hash([...sender.toFields(), session]);

const cipher = Lib.encrypt([a, b], pubKey, Field.random(), { context });
const { m } = Lib.decrypt(cipher, prvKey, { context }); // [a, b]

// Prove the encryption of two values
const { Input, Enc } = HashEncoding.createPrograms(2);
```

-   **Never reuse the random nonce.** Two encryptions with the same nonce reveal the differences of their values.
-   **Set and check `context`.** Proofs are public, so anyone can submit a copy. A proof is only bound to a sender or a session if `context` is, and if the contract that verifies the proof checks it.
-   **Use `Lib.scale` for points that can be zero.** In a circuit, o1js' `Group.scale` lets the prover choose the multiple of a zero point.
-   **Homomorphic values must be small.** The programs do not prove a range, so check it if senders are not trusted.

## Homomorphic decryption in Node.js

Decrypting a homomorphic ciphertext is a search, which a precomputed baby step table speeds up. Helpers to save and load the table are in a Node.js-only entry:

```ts
import { ECElGamal } from '@auxo-dev/auxo-libs';
import { prepareBabySteps, loadBabySteps } from '@auxo-dev/auxo-libs/node';

await prepareBabySteps(10 ** 6, 'babySteps-1e6.bin'); // once
const table = await loadBabySteps('babySteps-1e6.bin');
const value = ECElGamal.Lib.babyStepGiantStep(point, table, 1n, 10n ** 12n);
```

## Off-chain storage

`MerkleStorage` is an off-chain copy of records whose Merkle root is stored on-chain, for zkApps, servers and clients.

Extend `MerkleStorage` with the witness classes of your contract, and the hash of a record:

```ts
import { Field, MerkleWitness, PublicKey, Poseidon } from 'o1js';
import { MerkleStorage } from '@auxo-dev/auxo-libs';

class UserWitness extends MerkleWitness(21) {}

class UserStorage extends MerkleStorage<PublicKey, [typeof UserWitness]> {
    constructor() {
        super(UserWitness);
    }

    calculateLeaf(user: PublicKey): Field {
        return Poseidon.hash(user.toFields());
    }
}

let storage = new UserStorage();
storage.set(5, user);
storage.append(anotherUser); // index 6
storage.get(5);
storage.getWitness(5); // UserWitness
storage.assertRoot(contract.root.get()); // throws if it is different
```

| Method                                      | Description                                             |
| ------------------------------------------- | ------------------------------------------------------- |
| `set`, `setMany`, `append`                  | Add or replace records. `setMany` is faster than a loop |
| `setLeaf`                                   | Set a hash when the record is unknown                   |
| `get`, `getLeaf`, `entries`, `getNextIndex` | Read records and hashes                                 |
| `root`, `getRoot`                           | Root of the storage, or of an inner tree                |
| `getWitness`, `getLevelWitness`             | Witness of a record, or of only one level               |
| `draft`, `commit`                           | Try changes before keeping them                         |
| `save`, `load`                              | Convert to JSON and back                                |
| `assertRoot`                                | Compare with the on-chain state                         |

### Drafts

Prepare the next transaction before the current one is included. A draft doesn't copy the trees, and can have its own drafts.

```ts
let draft = storage.draft();
let witness = draft.getWitness(draft.getNextIndex());
draft.append(user);
// Once the transaction is included. To drop the changes, ignore the draft
draft.commit();
```

A draft throws an error if its storage changed in the meantime. Fields added by a subclass are shared with its drafts, so keep data in records.

### Saving

```ts
let snapshot = storage.save((user) => user.toBase58());
await database.write(JSON.stringify(snapshot));

let restored = new UserStorage();
restored.load(snapshot, (json) => PublicKey.fromBase58(json));
```

`load` checks the root and all records, and changes nothing if the snapshot is incorrect.

### Trees inside trees

Pass a witness class for each level. Indexes and witnesses are arrays, starting from the root:

```ts
class MemberStorage extends MerkleStorage<
    PublicKey,
    [typeof CommitteeWitness, typeof MemberWitness]
> {
    constructor() {
        super(CommitteeWitness, MemberWitness);
    }
    // ...
}

storage.set([committee, member], key);
storage.append(key, [committee]);
let [committeeWitness, memberWitness] = storage.getWitness([committee, member]);
```

Trees without any record have a leaf of zero. Use `getLevelWitness([committee])` to add the first record.

### Large keys

Use `MerkleWitness(255)` for keys with up to 254 bits, such as shifted hashes.

## Contracts that call each other

`Utils.requireCaller` makes sure that a method is only called by one contract. It is only safe if that contract restricts its `access` permission, and it needs an account for the caller's token. `Utils.prepareCaller` does both when the caller is deployed:

```ts
import { AccountUpdate, Mina } from 'o1js';
import { Utils } from '@auxo-dev/auxo-libs';

// In a method of the callee
Utils.requireCaller(this.caller.getAndRequireEquals(), this);

// Deploy both contracts. Sign with the keys of both
await Mina.transaction(sender, async () => {
    AccountUpdate.fundNewAccount(sender, 3);
    await caller.deploy();
    await callee.deploy();
    callee.caller.set(caller.address);
    Utils.prepareCaller(caller, callee);
});
```

-   **The caller's permissions can never change**, and plain payments to it are rejected. Pass other permissions as a third parameter: unsafe ones throw an error.
-   **Read the state of another contract** with `Utils.requireState(address, { [position]: value })`, or `Utils.requireStateAt(address, position, value)` if the position is a variable.

## Profiler

```ts
import * as fs from 'fs/promises';

const profiler = Utils.getProfiler('my-run', fs, {
    onRecord: ({ label, seconds }) => console.log(`${label}: ${seconds} s`),
});
// Calls can overlap, and labels can be repeated
const proof = await profiler.measure('prove', () => MyProgram.prove(input));
await profiler.store(); // appends a summary to profiler/my-run.md
```

## Parallel processes in Node.js

`ProcessPool` runs each job in one of several processes. Data and results are strings.

```ts
import { fileURLToPath } from 'url';
import { ProcessPool } from '@auxo-dev/auxo-libs/node';

const worker = fileURLToPath(new URL('worker.js', import.meta.url));
const pool = new ProcessPool(worker, 4);
const results = await Promise.all(jobs.map(pool.run));
pool.stop(); // after all jobs, unfinished ones never settle
```

```ts
// worker.js replies once to each job
process.on('message', async (job) => {
    try {
        process.send({ result: await prove(job) });
    } catch (error) {
        process.send({ error: String(error) });
    }
});
```

## How to build

```sh
npm run build
```

## How to run tests

```sh
npm run test
npm run testw # watch mode
```

## How to run coverage

```sh
npm run coverage
```

## License

[Apache-2.0](LICENSE)
