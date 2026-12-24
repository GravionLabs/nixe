// Runs the Android build and repeats it when a Maven repository refused a download for the moment, with
// `429` or a `5xx` status (#1933, docs/android.md "Gradle cache in CI"). Every other failure ends the run
// at once. The output of every attempt goes to the log; the exit code is that of the last attempt.
// Usage: node scripts/android/build-with-retry.mts <command> [arguments...]
// ANDROID_BUILD_RETRY_WAIT_SECONDS sets the first wait (default 60), for the tests.
import { spawn } from "node:child_process";
import { constants } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

const ATTEMPTS = 3;
const WAIT_SECONDS = 60;
/** How long the output of a finished build is still read, when a process it left behind holds the pipe. */
const DRAIN_MS = 5000;
// What Gradle prints for a download from a repository: `Could not GET '…'. Received status code 429 from server: …`
const REFUSAL = /Received status code (429|5\d\d) from server/;

interface Attempt {
  code: number;
  /** The status of the refusal the output showed. */
  status?: string;
}

/** Runs the command once and passes its output on while it looks for a refusal in it. */
function attempt(command: string, args: string[]): Promise<Attempt> {
  return new Promise((done) => {
    let status: string | undefined;
    const child = spawn(command, args, { stdio: ["inherit", "pipe", "pipe"] });
    const forward = (from: NodeJS.ReadableStream, to: NodeJS.WritableStream) => {
      // The end of the chunk before: the message may be split between two.
      let tail = "";
      from.on("data", (chunk: Buffer) => {
        to.write(chunk);
        const text = tail + chunk.toString("latin1");
        status ??= REFUSAL.exec(text)?.[1];
        tail = text.slice(-100);
      });
    };
    forward(child.stdout, process.stdout);
    forward(child.stderr, process.stderr);

    let drain: ReturnType<typeof setTimeout> | undefined;
    child.on("error", (error) => {
      console.error(`${command}: ${error.message}`);
      done({ code: 127 });
    });
    child.on("exit", () => {
      drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, DRAIN_MS);
    });
    child.on("close", (code, signal) => {
      clearTimeout(drain);
      done({ code: code ?? 128 + (signal ? constants.signals[signal] : 0), status });
    });
  });
}

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("usage: node scripts/android/build-with-retry.mts <command> [arguments...]");
  process.exit(2);
}
const set = Number(process.env["ANDROID_BUILD_RETRY_WAIT_SECONDS"] || WAIT_SECONDS);
const first = set >= 0 ? set : WAIT_SECONDS;

for (let number = 1; ; number++) {
  const { code, status } = await attempt(command, args);
  if (code === 0 || !status || number === ATTEMPTS) {
    // Not process.exit: it would cut off output that is still being written.
    process.exitCode = code;
    break;
  }
  // 60 s, then 180 s.
  const wait = first * 3 ** (number - 1);
  // The newline: a workflow command counts only at the start of a line.
  console.log(
    `\n::warning::a repository answered with ${status}; attempt ${number + 1} of ${ATTEMPTS} starts in ${wait} s`,
  );
  await sleep(wait * 1000);
}
