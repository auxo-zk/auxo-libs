import { ChildProcess, fork } from 'child_process';

export { ProcessPool };

type Job = {
    data: string;
    resolve: (result: string) => void;
    reject: (error: Error) => void;
};

/** Reply of a worker to a job */
type Message = { result?: string; error?: string };

/**
 * Local processes that run jobs in parallel, such as proofs. Each worker runs
 * one job at a time.
 *
 * A worker receives the job's data with `process.on('message')`, and MUST reply
 * once with `process.send({ result })` or `process.send({ error })`, which are
 * strings. If it stops during a job, another worker runs the job again.
 */
class ProcessPool {
    private readonly workers = new Map<ChildProcess, Job | undefined>();
    private readonly queue: Job[] = [];
    private isStopped = false;

    /**
     * @param worker Path of the JavaScript file that each process runs
     * @param size Number of processes
     */
    constructor(worker: string, size: number) {
        for (let i = 0; i < size; i++) {
            let process = fork(worker);
            this.workers.set(process, undefined);
            process.on('message', (message: Message) =>
                this.finish(process, message)
            );
            process.on('error', (error) => this.remove(process, error));
            process.on('exit', () =>
                this.remove(process, new Error('The worker has stopped!'))
            );
        }
    }

    readonly run = (data: string): Promise<string> =>
        new Promise((resolve, reject) => {
            this.queue.push({ data, resolve, reject });
            this.assign();
        });

    /**
     * Stop all processes. Wait for the jobs first: unfinished ones never settle
     */
    stop() {
        this.isStopped = true;
        for (let worker of this.workers.keys()) worker.kill();
    }

    private assign() {
        if (this.workers.size === 0)
            for (let job of this.queue.splice(0))
                job.reject(new Error('No workers are running!'));
        for (let [worker, current] of this.workers) {
            if (current) continue;
            let job = this.queue.shift();
            if (!job) return;
            this.workers.set(worker, job);
            worker.send(job.data);
        }
    }

    private finish(worker: ChildProcess, { result, error }: Message) {
        let job = this.workers.get(worker);
        this.workers.set(worker, undefined);
        if (result !== undefined) job?.resolve(result);
        else job?.reject(new Error(error));
        this.assign();
    }

    private remove(worker: ChildProcess, error: Error) {
        let job = this.workers.get(worker);
        if (!this.workers.delete(worker) || this.isStopped) return;
        // Another worker can still finish it
        if (job && this.workers.size > 0) this.queue.unshift(job);
        else job?.reject(error);
        this.assign();
    }
}
