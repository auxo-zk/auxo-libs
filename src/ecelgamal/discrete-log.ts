import { Field, Group, Scalar } from 'o1js';

export { BabyStepTable, bruteForce, babyStepGiantStep, createBabySteps, solve };

/**
 * Discrete logarithms of small values on Pallas, for decrypting additively
 * homomorphic ciphertexts.
 *
 * The curve arithmetic is done on plain bigints in affine coordinates. Points
 * are moved forward in batches of lanes that share a single field inversion
 * (Montgomery's trick), which makes an addition about 30x cheaper than
 * `Group.add`. Lookups are keyed by the x-coordinate, so a baby step table of
 * size m covers both jG and -jG for j in [1, m].
 */

const P = Field.ORDER;
const Q = Scalar.ORDER;
const LANES = 1024;
const MASK_32 = 0xffffffffn;

type Point = { x: bigint; y: bigint; infinity: boolean };

const INFINITY: Point = { x: 0n, y: 0n, infinity: true };

function mod(a: bigint, n = P): bigint {
    a %= n;
    return a < 0n ? a + n : a;
}

function inverse(a: bigint, n = P): bigint {
    a = mod(a, n);
    if (a === 0n) throw new Error('Cannot invert zero');
    let b = n;
    let x = 0n;
    let u = 1n;
    while (a !== 0n) {
        let q = b / a;
        [b, a] = [a, b - q * a];
        [x, u] = [u, x - q * u];
    }
    return mod(x, n);
}

function toPoint(g: Group): Point {
    let x = g.x.toBigInt();
    let y = g.y.toBigInt();
    // o1js represents the point at infinity as (0, 0), which is not on the curve
    return x === 0n && y === 0n ? INFINITY : { x, y, infinity: false };
}

function neg(a: Point): Point {
    return a.infinity ? a : { x: a.x, y: mod(-a.y), infinity: false };
}

function add(a: Point, b: Point): Point {
    if (a.infinity) return b;
    if (b.infinity) return a;
    let lambda: bigint;
    if (a.x === b.x) {
        if (mod(a.y + b.y) === 0n) return INFINITY;
        // Pallas has a = 0: lambda = 3x^2 / 2y
        lambda = mod(3n * a.x * a.x * inverse(2n * a.y));
    } else {
        lambda = mod((b.y - a.y) * inverse(b.x - a.x));
    }
    let x = mod(lambda * lambda - a.x - b.x);
    return { x, y: mod(lambda * (a.x - x) - a.y), infinity: false };
}

function multiple(a: Group, k: bigint): Point {
    return k === 0n ? INFINITY : toPoint(a.scale(Scalar.from(mod(k, Q))));
}

/** Adds `delta` to every point, with one field inversion for all of them. */
function addToAll(points: Point[], delta: Point) {
    let n = points.length;
    let denominators = new Array<bigint>(n);
    let prefixes = new Array<bigint>(n);
    let special = new Array<boolean>(n);
    let product = 1n;
    for (let i = 0; i < n; i++) {
        let p = points[i];
        // Infinity, doubling and adding the inverse are left to `add()`
        special[i] = p.infinity || p.x === delta.x;
        denominators[i] = special[i] ? 1n : mod(p.x - delta.x);
        prefixes[i] = product;
        product = (product * denominators[i]) % P;
    }
    let inv = inverse(product);
    for (let i = n - 1; i >= 0; i--) {
        let p = points[i];
        let denominatorInv = (inv * prefixes[i]) % P;
        inv = (inv * denominators[i]) % P;
        if (special[i]) {
            points[i] = add(p, delta);
            continue;
        }
        let lambda = mod((p.y - delta.y) * denominatorInv);
        let x = mod(lambda * lambda - p.x - delta.x);
        points[i] = { x, y: mod(lambda * (p.x - x) - p.y), infinity: false };
    }
}

/**
 * Visits start + k * delta for k = 0, 1, ..., count - 1, in order of k within
 * each batch, until `visit` returns true.
 */
function walk(
    start: Point,
    delta: Point,
    count: bigint,
    visit: (k: bigint, point: Point) => boolean
): boolean {
    let lanes = Number(count < BigInt(LANES) ? count : BigInt(LANES));
    if (lanes === 0) return false;
    let points: Point[] = [start];
    for (let i = 1; i < lanes; i++) points.push(add(points[i - 1], delta));
    let jump = INFINITY;
    for (let i = 0; i < lanes; i++) jump = add(jump, delta);
    for (let base = 0n; base < count; base += BigInt(lanes)) {
        for (let i = 0; i < lanes; i++) {
            let k = base + BigInt(i);
            if (k >= count) return false;
            if (visit(k, points[i])) return true;
        }
        addToAll(points, jump);
    }
    return false;
}

/**
 * Baby steps jG for j in [1, size], in a hash table keyed by the low 64 bits
 * of their x-coordinate. Since -jG has the same x-coordinate, a table of size
 * m resolves values in [-m, m].
 *
 * Memory use is about 12 bytes per slot, so 200 MB for a table of size 10^7.
 */
class BabyStepTable {
    readonly size: number;
    private keysLow: Uint32Array;
    private keysHigh: Uint32Array;
    private values: Uint32Array;
    private mask: number;

    private constructor(size: number) {
        if (!Number.isInteger(size) || size < 1 || size >= 2 ** 32)
            throw new Error('Table size must be an integer in [1, 2^32)');
        this.size = size;
        let capacity = 2 ** Math.ceil(Math.log2(size / 0.7));
        this.keysLow = new Uint32Array(capacity);
        this.keysHigh = new Uint32Array(capacity);
        this.values = new Uint32Array(capacity);
        this.mask = capacity - 1;
    }

    /** Computes jG for j in [1, size]. */
    static generate(size: number): BabyStepTable {
        let table = new BabyStepTable(size);
        let generator = toPoint(Group.generator);
        walk(generator, generator, BigInt(size), (k, point) => {
            table.insert(
                Number(point.x & MASK_32),
                Number((point.x >> 32n) & MASK_32),
                Number(k) + 1
            );
            return false;
        });
        return table;
    }

    /** Serializes the table: its size, then the 64-bit key of each jG. */
    toBytes(): Uint8Array {
        let bytes = new Uint8Array(4 + 8 * this.size);
        let view = new DataView(bytes.buffer);
        view.setUint32(0, this.size, true);
        for (let slot = 0; slot <= this.mask; slot++) {
            let j = this.values[slot];
            if (j === 0) continue;
            view.setUint32(4 + 8 * (j - 1), this.keysLow[slot], true);
            view.setUint32(8 + 8 * (j - 1), this.keysHigh[slot], true);
        }
        return bytes;
    }

    static fromBytes(bytes: Uint8Array): BabyStepTable {
        let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        let size = view.getUint32(0, true);
        if (bytes.length !== 4 + 8 * size)
            throw new Error('Invalid baby step table');
        let table = new BabyStepTable(size);
        for (let j = 1; j <= size; j++) {
            table.insert(
                view.getUint32(4 + 8 * (j - 1), true),
                view.getUint32(8 + 8 * (j - 1), true),
                j
            );
        }
        return table;
    }

    /**
     * Returns j in [1, size] such that x is the x-coordinate of +-jG, or 0.
     * Only the low 64 bits are compared: callers must check the full point.
     */
    lookup(x: bigint): number {
        let low = Number(x & MASK_32);
        let high = Number((x >> 32n) & MASK_32);
        for (let slot = low & this.mask; ; slot = (slot + 1) & this.mask) {
            let j = this.values[slot];
            if (j === 0) return 0;
            if (this.keysLow[slot] === low && this.keysHigh[slot] === high)
                return j;
        }
    }

    private insert(low: number, high: number, j: number) {
        for (let slot = low & this.mask; ; slot = (slot + 1) & this.mask) {
            if (this.values[slot] === 0) {
                this.keysLow[slot] = low;
                this.keysHigh[slot] = high;
                this.values[slot] = j;
                return;
            }
        }
    }
}

function checkStep(step: bigint) {
    if (step <= 0n) throw new Error('Step must be positive');
}

/**
 * Finds v = w * step with w * step <= max such that point = vG, by trying
 * every value in turn.
 */
function bruteForce(point: Group, step = 1n, max = Field.ORDER): Field {
    checkStep(step);
    let target = toPoint(point);
    let result: bigint | undefined;
    walk(
        INFINITY,
        multiple(Group.generator, step),
        max / step + 1n,
        (w, test) => {
            let found = target.infinity
                ? test.infinity
                : !test.infinity && test.x === target.x && test.y === target.y;
            if (found) result = w * step;
            return found;
        }
    );
    if (result === undefined) throw new Error('No valid value found!');
    return Field(result);
}

/** Builds a baby step table of the given size in memory. */
function createBabySteps(size: number): BabyStepTable {
    return BabyStepTable.generate(size);
}

/**
 * Finds v = w * step with w * step <= max such that point = vG.
 *
 * Takes about (max / step) / (2 * table.size) curve additions, so a table of
 * size 10^7 resolves values up to 10^14 in a few million additions.
 */
function babyStepGiantStep(
    point: Group,
    table: BabyStepTable,
    step = 1n,
    max = Field.ORDER
): Field {
    return solve([point], table, max, step)[0];
}

/**
 * Finds, for each point, v = w * step with 0 <= v <= max such that
 * point = vG. Throws if any point has no such v.
 *
 * All points are searched together, with one field inversion per round, so
 * solving 1000 points costs about as many curve additions as 1000 separate
 * searches but runs several times faster. Each point takes at most
 * (max / step) / (2 * table.size) + 1 additions: the table size can be chosen
 * independently of max, and a larger table makes every search shorter.
 */
function solve(
    points: Group[],
    table: BabyStepTable,
    max: bigint,
    step = 1n
): Field[] {
    checkStep(step);
    if (max < 0n) throw new Error('max must not be negative');
    let maxW = max / step;
    let m = BigInt(table.size);
    let width = 2n * m + 1n;
    // Giant step i of a point covers w = m + i * width + s for s in [-m, m]
    let count = maxW / width + 1n;
    let stepInverse = step === 1n ? 1n : inverse(step, Q);
    let minusM = neg(multiple(Group.generator, m));
    let minusWidth = neg(multiple(Group.generator, width));

    // Each point gets k lanes, lane r doing giant steps i = r, r + k, ...
    let k = Math.max(1, Math.floor(LANES / Math.max(points.length, 1)));
    if (BigInt(k) > count) k = Number(count);
    let jump = INFINITY;
    for (let r = 0; r < k; r++) jump = add(jump, minusWidth);

    let lanePoints: Point[] = [];
    let laneTargets: number[] = [];
    let laneOffsets: number[] = [];
    points.forEach((point, t) => {
        let target = toPoint(point);
        // o1js cannot scale the point at infinity, which stays at infinity
        if (!target.infinity && stepInverse !== 1n)
            target = toPoint(point.scale(Scalar.from(stepInverse)));
        let lane = add(target, minusM);
        for (let r = 0; r < k; r++) {
            lanePoints.push(lane);
            laneTargets.push(t);
            laneOffsets.push(r);
            lane = add(lane, minusWidth);
        }
    });

    // Filled with undefined, not empty slots, which map() would skip
    let results: (bigint | undefined)[] = points.map(() => undefined);
    for (let round = 0n; lanePoints.length > 0; round++) {
        let nextPoints: Point[] = [];
        let nextTargets: number[] = [];
        let nextOffsets: number[] = [];
        for (let l = 0; l < lanePoints.length; l++) {
            let t = laneTargets[l];
            if (results[t] !== undefined) continue;
            let i = round * BigInt(k) + BigInt(laneOffsets[l]);
            if (i >= count) continue;
            let test = lanePoints[l];
            let s = findBabyStep(table, test);
            if (s !== undefined) {
                // w is the only value in [0, width * count) for this point
                results[t] = m + i * width + s;
                continue;
            }
            nextPoints.push(test);
            nextTargets.push(t);
            nextOffsets.push(laneOffsets[l]);
        }
        // Drop the lanes of points that another lane solved in this round
        let keep = nextTargets.map((t) => results[t] === undefined);
        lanePoints = nextPoints.filter((_, l) => keep[l]);
        laneTargets = nextTargets.filter((_, l) => keep[l]);
        laneOffsets = nextOffsets.filter((_, l) => keep[l]);
        if (lanePoints.length > 0) addToAll(lanePoints, jump);
    }

    let missing = results
        .map((w, t) => (w === undefined || w > maxW ? t : -1))
        .filter((t) => t >= 0);
    if (missing.length > 0) {
        let multiples = step === 1n ? '' : ` that is a multiple of ${step}`;
        throw new Error(
            `No value in [0, ${max}]${multiples} found for point${
                missing.length > 1 ? 's' : ''
            } at index ${missing.slice(0, 10).join(', ')}${
                missing.length > 10 ? ', ...' : ''
            }`
        );
    }
    return results.map((w) => Field((w as bigint) * step));
}

/** Returns s in [-table.size, table.size] such that point = sG, if any. */
function findBabyStep(table: BabyStepTable, point: Point): bigint | undefined {
    if (point.infinity) return 0n;
    let j = table.lookup(point.x);
    if (j === 0) return undefined;
    let babyStep = multiple(Group.generator, BigInt(j));
    // The table compares 64 bits of x only
    if (babyStep.x !== point.x) return undefined;
    // P and -P share x: y tells them apart
    return babyStep.y === point.y ? BigInt(j) : -BigInt(j);
}
