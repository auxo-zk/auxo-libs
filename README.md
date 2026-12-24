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

5. **Utils**: Services can request to use generated keys for their use cases.

-   Benchmark
-   Mina account's config
-   Network interaction
-   zkApp's helpers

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
