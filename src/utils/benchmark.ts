import {
    FileSystem,
    Profiler,
    ProfilerOptions,
    ProfilerRun,
} from './constants.js';

export { getProfiler, getMemoryUsage };

const round = (x: number) => Math.round(x * 100) / 100;

/**
 * Measure the steps of a program
 * @param name Name of the file in the `profiler` folder
 */
function getProfiler(
    name: string,
    fs: FileSystem,
    { onRecord }: ProfilerOptions = {}
): Profiler {
    let times: Record<string, ProfilerRun[]> = {};
    let current: { label: string; run: ProfilerRun } | undefined;
    // Results of `onRecord` that `stop` can not wait for
    let pending: Promise<void>[] = [];

    const begin = (label: string) => {
        let run: ProfilerRun = { start: performance.now() };
        times[label] = [...(times[label] ?? []), run];
        return run;
    };
    const finish = async (label: string, run: ProfilerRun) => {
        run.end = performance.now();
        await onRecord?.({ label, seconds: (run.end - run.start) / 1000 });
    };

    return {
        get times() {
            return times;
        },
        start(label: string) {
            current = { label, run: begin(label) };
        },
        stop() {
            if (!current) throw new Error('No step has started!');
            if (current.run.end !== undefined) return this;
            let record = finish(current.label, current.run);
            // Handled by `store`, it should not stop the process before
            record.catch(() => undefined);
            pending.push(record);
            return this;
        },
        async measure<T>(label: string, call: () => Promise<T>): Promise<T> {
            let run = begin(label);
            let result: T;
            try {
                result = await call();
            } catch (error) {
                await finish(label, run).catch(() => undefined);
                throw error;
            }
            await finish(label, run);
            return result;
        },
        async store() {
            let profilingData = `## Times for ${name}\n\n`;
            profilingData += `| Name | time passed in s | runs | average in s | slowest in s |\n|---|---|---|---|---|`;
            let totalTimePassed = 0;

            Object.entries(times).forEach(([label, runs]) => {
                let seconds = runs.flatMap(({ start, end }) =>
                    end === undefined ? [] : [(end - start) / 1000]
                );
                if (seconds.length === 0) return;
                let timePassed = seconds.reduce((sum, e) => sum + e, 0);
                totalTimePassed += timePassed;

                let average = timePassed / seconds.length;
                let slowest = seconds.reduce((a, b) => Math.max(a, b));
                profilingData += `\n|${label}|${round(timePassed)}|${
                    seconds.length
                }|${round(average)}|${round(slowest)}|`;
            });

            // Steps can overlap, so it can be longer than the benchmark
            profilingData += `\n\nIn total, all steps took ${round(
                totalTimePassed
            )} seconds\n\n\n`;

            await fs.mkdir?.('profiler', { recursive: true });
            await fs.appendFile(`profiler/${name}.md`, profilingData);
            await Promise.all(pending.splice(0));
        },
    };
}

/**
 * Get current memory usage
 * @returns Thread's memory usage in MB, or `NaN` if not available (browsers)
 */
function getMemoryUsage(): number {
    if (
        typeof process === 'undefined' ||
        typeof process.memoryUsage !== 'function'
    )
        return NaN;
    return Math.floor(process.memoryUsage().rss / 1024 / 1024);
}
