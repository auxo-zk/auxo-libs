import { Field } from 'o1js';
import { BoolDynamicArray } from './DynamicArray.js';

export { ActionMask };

function ActionMask(numActionTypes: number) {
    return class _ActionMask extends BoolDynamicArray(numActionTypes) {
        static createMask(actionEnum: Field): _ActionMask {
            return new _ActionMask(new _ActionMask().indexMask(actionEnum));
        }
    };
}
