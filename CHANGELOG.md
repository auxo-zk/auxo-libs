# Changelog

## 2.3.0

Existing verification keys don't change.

### Added

-   Contracts that call each other: `Utils.prepareCaller` sets up a contract that calls another one protected by `requireCaller`, with `callerPermissions`. `lockedPermissions` and `initializeAccount` create accounts whose permissions can never change
-   `Utils.requireState` and `Utils.requireStateAt` read the state of another account in a method, without another proof
-   Circuit helpers in `Utils`: `lengthMask`, `maskPoint`, `select`, `selectPoint`, `toPoints`, `toCoordinates`, `getOffset` and `calculateSubtreeRoot`
-   `ProcessPool` in `@auxo-dev/auxo-libs/node`: run jobs, such as proofs, in parallel processes
-   `getProfiler`: `measure` times a call, even if it throws, and calls can overlap. The `onRecord` option is called after each step, to print or save it immediately

### Changed

-   `getProfiler` keeps every run of a label, so `times[label]` is now an array: replace `times[label].end` with `times[label][0].end`
-   `store()` writes one row for each label with its total, number of runs, average and slowest run, and leaves out steps that didn't finish
-   The `Profiler` type has a new method `measure`, which your own implementations need too

## 2.2.0 (2026-12-25)

Existing verification keys don't change.

### Added

-   `MerkleStorage`: merged from `@auxo-dev/zkapp-offchain-storage`, whose previous classes and functions it replaces. It supports any number of levels and any height, drafts, saving and restoring, appending, setting many records and checking the root

### Migrating from `zkapp-offchain-storage` 1.x

Roots and witnesses stay the same if heights and hashes do.

| 1.x                                                        | 2.2.0                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| `OneLevelStorage`, `TwoLevelStorage`, `ThreeLevelStorage`  | `MerkleStorage` with 1, 2 or 3 witness classes                           |
| `KeyValueStorage`                                          | `MerkleStorage` with `MerkleWitness(255)`                                |
| `getBestHeight`, `MTWitness*`, `NewMTWitness*`, `EmptyMT*` | `class MyWitness extends MerkleWitness(height) {}`                       |
| `updateRawLeaf({ level1Index, level2Index }, leaf)`        | `set([i, j], record)`                                                    |
| `updateLeaf`                                               | `setLeaf`                                                                |
| `getLevel1Witness(i)`, `getLevel2Witness(i, j)`            | `getLevelWitness([i])`, `getLevelWitness([i, j])`                        |
| `getWitness(i, j).level1`                                  | `getWitness([i, j])[0]`                                                  |
| `leafs`                                                    | `entries()`, `get`, `getLeaf`                                            |
| `updateInternal(i, emptyTree)`                             | Not needed. A tree is created with its first record                      |
| `calculateLevel1Index`                                     | Calculate the index before calling the storage                           |
| `AddressMap`, `ZkAppRef`                                   | `MerkleStorage<PublicKey, ...>`, and verify the witness in your contract |

`getBestHeight` picked one of these heights: 2, 3, 4, 5, 6, 8, 10, 16, 32, 64, 128, 255. Use the same one to keep your roots.

## 2.1.0 (2026-12-24)

### Added

-   `ECElGamal`: merged from `@auxo-dev/o1js-encrypt`. Import it from `@auxo-dev/auxo-libs` instead
-   `@auxo-dev/auxo-libs/node`: Node.js-only `prepareBabySteps` and `loadBabySteps`

### Changed

-   `Utils.fieldXOR` needs about 25 constraints instead of 1900. Results are the same, but verification keys of circuits that use it change

### Migrating from `o1js-encrypt` 1.1.0

Ciphertexts, proofs and verification keys are not compatible:

-   Security: decryption can't be forged with a zero `R` or `U`, or with a private key that doesn't match the public key. Zero public keys and nonces are rejected
-   `Lib.encrypt` and `Lib.decrypt` take any number of values, with one key exchange. `HashEncoding.createPrograms(size)` proves them
-   `Lib.decrypt` fails with a wrong key or a modified ciphertext, instead of returning an incorrect value
-   Program inputs have a `context` that binds proofs to a sender, a session, etc.
-   `Lib.scale` multiplies points that can be zero, and `Lib.commit` calculates commitments
-   `Lib.homomorphicDecrypt` supports an empty list
-   `loadBabySteps` moved to the `/node` entry and returns a `BabyStepTable`: regenerate saved tables with `prepareBabySteps`
-   `Lib.solve` finds many discrete logarithms at once

## 2.0.0 (2026-12-24)

Verification keys change: recompile and redeploy your contracts.

### Breaking

-   Require o1js 3.1.0 (Mina Mesa upgrade) and Node.js >= 22.19.5
-   `o1js` is now a peer dependency: install it in your project
-   Remove `CustomScalar` (use `Scalar`), `Utils.fromUInt64ToScalar(x)` (use `Scalar.fromField(x.value)`) and `Utils.requireSignature` (use `AccountUpdate.createSigned`)
-   `DynamicArray`, `StaticArray`: `set` rejects indexes beyond the array's capacity
-   `DynamicArray`: reject invalid witnessed lengths, and out-of-range or negative amounts in `slice`, `pop` and shifts
-   `assertRollupActions`: the limit only applies to actions after the proof, so a backlog can't block rollups. The rollup program must prove that `nextActionState` follows from `initialActionState`
-   `deployZkAppsWithToken`: also signs with the token owner's key

### Fixed

-   `DynamicArray`: `insert` works at the end and on empty arrays, `includes` ignores padding, `slice` and `shiftLeft` can return an empty array
-   `getMemoryUsage`, and `logger.memoryUsage`, work in browsers
-   `getProfiler().store()` creates the `profiler` folder if it doesn't exist
-   The package includes documentation comments and correct types for CommonJS
-   `updateActionState` no longer reverses its input

### Security

-   `requireCaller` is only safe if the caller contract restricts its `access` permission. This is now documented; check your contracts
