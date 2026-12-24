import {
    Bool,
    Field,
    Group,
    Poseidon,
    Provable,
    PublicKey,
    Reducer,
    Scalar,
    SmartContract,
    Struct,
    method,
} from 'o1js';
import {
    Bit255DynamicArray,
    BoolDynamicArray,
    FieldDynamicArray,
    GroupDynamicArray,
    PublicKeyDynamicArray,
    ScalarDynamicArray,
} from './DynamicArray.js';
import { Bit255 } from './Bit255.js';

describe('DynamicArray', () => {
    const MAX_HEIGHT = 5;
    class BoolArray extends BoolDynamicArray(MAX_HEIGHT) {}
    class Bit255Array extends Bit255DynamicArray(MAX_HEIGHT) {}
    class FieldArray extends FieldDynamicArray(MAX_HEIGHT) {}
    class GroupArray extends GroupDynamicArray(MAX_HEIGHT) {}
    class PublicKeyArray extends PublicKeyDynamicArray(MAX_HEIGHT) {}
    class ScalarArray extends ScalarDynamicArray(MAX_HEIGHT) {}

    class CustomStruct extends Struct({
        value1: Field,
        dynamicArray: GroupArray,
        value2: Field,
    }) {}

    it('Should be provable', async () => {
        class Action extends Struct({
            boolArr: BoolArray,
            bit255Arr: Bit255Array,
            fieldArr: FieldArray,
            // groupArr: GroupArray,
            pubKeyArr: PublicKeyArray,
            scalarArr: ScalarArray,
        }) {}
        class TestDynamicArray extends SmartContract {
            reducer = Reducer({ actionType: Action });

            @method
            async test(action: Action) {
                this.reducer.dispatch(action);
            }
        }

        await TestDynamicArray.analyzeMethods();
    });

    it('Should serialize BoolDynamicArray correctly', async () => {
        let boolValues = [Bool(true), Bool(false), Bool(true), Bool(false)];
        let boolArray = new BoolArray(boolValues);
        BoolArray.fromFields(boolArray.toFields())
            .hash()
            .assertEquals(
                Poseidon.hash([
                    boolArray.length,
                    ...boolArray.values.map((e) => e.toFields()).flat(),
                ])
            );
    });

    it('Should serialize Bit255DynamicArray correctly', async () => {
        let bit255Values = [
            Bit255.fromScalar(Scalar.random()),
            Bit255.fromScalar(Scalar.random()),
            Bit255.fromScalar(Scalar.random()),
            Bit255.fromScalar(Scalar.random()),
        ];
        let bit255Array = new Bit255Array(bit255Values);
        Bit255Array.fromFields(bit255Array.toFields())
            .hash()
            .assertEquals(
                Poseidon.hash([
                    bit255Array.length,
                    ...bit255Array.values
                        .map((e) => new Bit255(e).toFields())
                        .flat(),
                ])
            );
    });

    it('Should serialize FieldDynamicArray correctly', async () => {
        let fieldValues = [Field(0), Field(1), Field(2), Field(1)];
        let fieldArray = new FieldArray(fieldValues);
        FieldArray.fromFields(fieldArray.toFields())
            .hash()
            .assertEquals(
                Poseidon.hash([Field(fieldValues.length), ...fieldValues])
            );
    });

    it('Should serialize GroupDynamicArray correctly', async () => {
        let groupValues = [Group.generator, Group.zero, Group.generator];
        let groupArray = new GroupArray(groupValues);
        GroupArray.fromFields(groupArray.toFields())
            .hash()
            .assertEquals(
                Poseidon.hash([
                    groupArray.length,
                    ...groupArray.values.map((e) => e.toFields()).flat(),
                ])
            );
    });

    it('Should serialize PublicKeyDynamicArray correctly', async () => {
        let pubKeyValues = [
            PublicKey.fromGroup(Group.generator),
            PublicKey.fromGroup(Group.zero),
            PublicKey.fromGroup(Group.generator),
        ];
        let pubKeyArray = new PublicKeyArray(pubKeyValues);
        PublicKeyArray.fromFields(pubKeyArray.toFields())
            .hash()
            .assertEquals(
                Poseidon.hash([
                    pubKeyArray.length,
                    ...pubKeyArray.values.map((e) => e.toFields()).flat(),
                ])
            );
    });

    it('Should serialize ScalarDynamicArray correctly', async () => {
        let scalarValues = [Scalar.random(), Scalar.random(), Scalar.random()];
        let scalarArray = new ScalarArray(scalarValues);
        ScalarArray.fromFields(scalarArray.toFields())
            .hash()
            .assertEquals(
                Poseidon.hash([
                    scalarArray.length,
                    ...scalarArray.values.map((e) => e.toFields()).flat(),
                ])
            );
    });

    it('Should serialize CustomStruct correctly', async () => {
        // CustomStruct
        let before = new CustomStruct({
            value1: Field(1),
            dynamicArray: new GroupArray([
                Group.generator,
                Group.zero,
                Group.generator,
            ]),
            value2: Field(2),
        });
        let after = CustomStruct.fromFields(CustomStruct.toFields(before));
        before.value1.assertEquals(after.value1);
        before.dynamicArray.hash().assertEquals(after.dynamicArray.hash());
        before.value2.assertEquals(after.value2);
    });

    describe('Operations', () => {
        const arr = (...v: number[]) => new FieldArray(v.map((e) => Field(e)));
        const elements = (a: FieldArray) =>
            a.values.slice(0, Number(a.length)).map(Number);

        // Run with witnessed inputs, so that constraints are really checked
        const run = (
            input: FieldArray,
            index: number,
            f: (a: FieldArray, i: Field) => void
        ) =>
            Provable.runAndCheck(() => {
                const a = Provable.witness(FieldArray, () => input);
                const i = Provable.witness(Field, () => Field(index));
                f(a as FieldArray, i);
            });
        const expectElements = (a: FieldArray, expected: number[]) => {
            a.length.assertEquals(expected.length);
            // padding stays null
            for (let i = 0; i < MAX_HEIGHT; i++)
                a.values[i].assertEquals(expected[i] ?? 0);
        };

        it.each([
            ['the start', [1, 2, 3], 0, [9, 1, 2, 3]],
            ['the middle', [1, 2, 3], 1, [1, 9, 2, 3]],
            ['the end', [1, 2, 3], 3, [1, 2, 3, 9]],
            ['the last free slot', [1, 2, 3, 4], 4, [1, 2, 3, 4, 9]],
            ['an empty array', [], 0, [9]],
        ])('Should insert at %s', async (_, input, index, expected) => {
            const constant = arr(...input);
            constant.insert(Field(index), Field(9));
            expect(elements(constant)).toEqual(expected);

            await run(arr(...input), index, (a, i) => {
                a.insert(i, Field(9));
                expectElements(a, expected);
            });
        });

        it('Should reject invalid inserts', async () => {
            const insert = (a: FieldArray, i: Field) => a.insert(i, Field(9));
            await expect(run(arr(1, 2), 3, insert)).rejects.toThrow();
            await expect(run(arr(1, 2, 3, 4, 5), 0, insert)).rejects.toThrow();
        });

        it('Should only include actual elements', async () => {
            await run(arr(1, 2), 0, (a, zero) => {
                a.includes(Field(2)).assertTrue();
                a.includes(Field(3)).assertFalse();
                a.includes(zero).assertFalse();
            });
            await run(arr(1, 0), 0, (a, zero) => a.assertIncludes(zero));
            await run(arr(1, 2, 3, 4, 5), 5, (a, i) => a.assertIncludes(i));
            expect(arr().includes(Field(0)).toBoolean()).toBe(false);
        });

        it('Should set up to the maximum size, regardless of length', async () => {
            await run(arr(), 4, (a, i) => {
                a.set(i, Field(9));
                a.get(i).assertEquals(9);
                a.length.assertEquals(0);
            });
            const set = (a: FieldArray, i: Field) => a.set(i, Field(9));
            await expect(run(arr(1), MAX_HEIGHT, set)).rejects.toThrow();
            expect(() => arr(1).set(Field(MAX_HEIGHT), Field(9))).toThrow();
        });

        it('Should reject a witnessed length above the maximum', async () => {
            const forged = (length: number) => {
                const a = arr(1);
                a.length = Field(length);
                return a;
            };
            const noop = () => undefined;
            await run(forged(MAX_HEIGHT), 0, noop);
            await expect(
                run(forged(MAX_HEIGHT + 1), 0, noop)
            ).rejects.toThrow();

            // also when nested in another struct
            class Nested extends Struct({ inner: FieldArray }) {}
            await expect(
                Provable.runAndCheck(() => {
                    Provable.witness(
                        Nested,
                        () => new Nested({ inner: forged(MAX_HEIGHT + 1) })
                    );
                })
            ).rejects.toThrow();
        });

        it('Should slice, shift, push and pop', async () => {
            await run(arr(1, 2, 3), 1, (a, i) => {
                expectElements(a.slice(i, Field(3)) as FieldArray, [2, 3]);
                expectElements(a.slice(a.length, a.length) as FieldArray, []);
                a.push(Field(4));
                expectElements(a, [1, 2, 3, 4]);
                a.pop(i);
                expectElements(a, [1, 2, 3]);
                a.shiftLeft(a.length);
                expectElements(a, []);
            });
            await run(arr(1, 2, 3, 4, 5), 0, (a) => {
                a.shiftLeft(a.length);
                expectElements(a, []);
            });
        });

        it.each([
            ['pop more than length', (a, n) => a.pop(n), 4],
            ['pop a negative amount', (a, n) => a.pop(n), -1],
            ['shift left more than length', (a, n) => a.shiftLeft(n), 4],
            ['shift left a negative amount', (a, n) => a.shiftLeft(n), -1],
            ['shift right over the maximum', (a, n) => a.shiftRight(n), 3],
            ['shift right a negative amount', (a, n) => a.shiftRight(n), -1],
            ['slice past the length', (a, n) => a.slice(Field(0), n), 4],
            ['slice to a negative end', (a, n) => a.slice(Field(0), n), -1],
            ['slice from past the end', (a, n) => a.slice(n, Field(1)), 2],
            ['slice from a negative start', (a, n) => a.slice(n, Field(1)), -1],
        ] as [string, (a: FieldArray, n: Field) => void, number][])(
            'Should not %s',
            async (_, f, n) => {
                expect(() => f(arr(1, 2, 3), Field(n))).toThrow();
                await expect(run(arr(1, 2, 3), n, f)).rejects.toThrow();
            }
        );

        it('Should keep the field layout', async () => {
            expect(arr(7, 8).toFields().map(Number)).toEqual([
                2, 7, 8, 0, 0, 0,
            ]);
        });
    });
});
