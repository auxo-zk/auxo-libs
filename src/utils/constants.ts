import {
    Cache,
    Field,
    IncludedTransaction,
    PendingTransaction,
    PrivateKey,
    PublicKey,
    RejectedTransaction,
    SmartContract,
    UInt32,
    UInt64,
} from 'o1js';

export {
    MAX_RETRY,
    TX_FEE,
    FileSystem,
    Profiler,
    ProfilerOptions,
    ProfilerRun,
    Logger,
    Program,
    Config,
    Base58Key,
    Key,
    ZkApp,
    FeePayer,
    TxResult,
    FetchedActions,
    FetchedEvents,
    ZkAppOptions,
    UtilsOptions,
};

const MAX_RETRY = 3;

const TX_FEE = 0.101 * 1e9;

type FileSystem = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    appendFile(...args: any): Promise<void>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    readFile(...args: any): Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mkdir?(...args: any): Promise<any>;
};

/** Times in ms. Without `end`, the step did not finish */
type ProfilerRun = { start: number; end?: number };

type Profiler = {
    /** All runs of each label, in the order they started */
    times: Record<string, ProfilerRun[]>;
    /** Start a step. Only one at a time, use `measure` for overlapping steps */
    start: (label: string) => void;
    /** Stop the step of the latest `start` */
    stop: () => Profiler;
    /** Measure a call, even if it throws. Calls can overlap */
    measure: <T>(label: string, call: () => Promise<T>) => Promise<T>;
    /** Append a summary of all finished steps to `profiler/<name>.md` */
    store: () => Promise<void>;
};

type ProfilerOptions = {
    /**
     * Called after each step, for example to print or save it immediately.
     * `measure` waits for it, and `store` waits for the ones of `stop`. They
     * throw its errors, but never instead of an error of the measured call.
     */
    onRecord?: (entry: {
        label: string;
        seconds: number;
    }) => void | Promise<void>;
};

type Logger = {
    info?: boolean;
    error?: boolean;
    memoryUsage?: boolean;
};

type Program = {
    name: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    compile(args?: any): Promise<{
        verificationKey: { data: string; hash: Field };
    }>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [key: string]: any;
};

type Config = {
    deployAliases: Record<
        string,
        {
            url: string;
            keyPath: string;
            feepayerKeyPath: string;
            feepayerAlias: string;
            fee: string;
        }
    >;
};

type Base58Key = {
    privateKey: string;
    publicKey: string;
};

type Key = {
    privateKey: PrivateKey;
    publicKey: PublicKey;
};

type ZkApp = {
    key: Key;
    contract: SmartContract;
    name: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    initArgs?: Record<string, any>;
    actionStates: Field[];
    actionss: Field[][][];
    eventss: Field[][][];
};

type FeePayer = {
    sender: Key;
    fee?: number | string | UInt64;
    memo?: string;
    nonce?: number;
};

type TxResult = PendingTransaction | RejectedTransaction | IncludedTransaction;

type FetchedActions = {
    actions: string[][];
    hash: string;
};

type FetchedEvents = {
    events: {
        data: string[];
        transactionInfo: {
            hash: string;
            memo: string;
            status: string;
        };
    }[];
    blockHeight: UInt32;
    blockHash: string;
    parentBlockHash: string;
    globalSlot: UInt32;
    chainStatus: string;
};

type ZkAppOptions = {
    name?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    initArgs?: Record<string, any>;
    actionStates?: Field[];
    actionss?: Field[][][];
    eventss?: Field[][][];
};

type UtilsOptions = {
    cache?: Cache;
    forceRecompile?: boolean;
    proofsEnabled?: boolean;
    profiler?: Profiler;
    logger?: Logger;
};
