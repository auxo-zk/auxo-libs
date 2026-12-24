# Changelog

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
