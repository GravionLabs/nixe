/**
 * The fake of `backend` for specs: it replaces each method of the object with a spy, so an answer is
 * given by method name and typed by `typeof backend`, and a renamed command or a changed result type
 * does not compile.
 *
 * Not `createFakeBackend` of `src/demo/kit/`: that one answers the commands by their Tauri name, for
 * the browser build and the e2e tests. Only specs import this file.
 */
import { vi } from "vitest";
import type { Mock } from "vitest";

import { backend } from "../app/core/file/backend";
import type { CommandError, CommandErrorCode } from "../app/core/i18n/command-error";

export type Backend = typeof backend;
export type BackendAnswers = Partial<Backend>;

export interface FakeBackend {
  /** Adds answers; one given before for the same method is replaced. */
  answer(answers: BackendAnswers): void;
  /**
   * Answers the file commands from files in memory, by absolute path, and returns them: a spec
   * changes the map to change the "disk".
   */
  useFiles(initial?: Record<string, string>): Map<string, string>;
  /**
   * The methods called without an answer. Each call rejected, but the code may have caught that:
   * check with `afterEach(() => fake.verify())`.
   */
  readonly missing: (keyof Backend)[];
  /** Throws with the names in `missing`, if any. */
  verify(): void;
}

/** Call it in `beforeEach`: it forgets the answers and calls of the test before. */
export function fakeBackend(answers: BackendAnswers = {}): FakeBackend {
  const current: BackendAnswers = { ...answers };
  const missing: (keyof Backend)[] = [];
  for (const name of Object.keys(backend) as (keyof Backend)[]) {
    const spy = vi.spyOn(backend, name) as unknown as Mock<(...args: unknown[]) => unknown>;
    spy.mockReset().mockImplementation((...args) => {
      const answer = current[name] as ((...args: unknown[]) => unknown) | undefined;
      if (answer) return answer(...args);
      missing.push(name);
      return Promise.reject(new Error(`fake backend: no answer for backend.${name}`));
    });
  }
  return {
    answer: (more) => void Object.assign(current, more),
    useFiles: (initial = {}) => {
      const files = new Map(Object.entries(initial));
      Object.assign(current, fileAnswers(files));
      return files;
    },
    missing,
    verify: () => {
      if (missing.length > 0)
        throw new Error(`fake backend: no answer for ${[...new Set(missing)].join(", ")}`);
    },
  };
}

/** A rejection in the shape of the core's `CommandError`. */
function failure(code: CommandErrorCode, detail: string, path?: string): CommandError {
  return { code, params: path === undefined ? {} : { path }, detail };
}

function fileAnswers(files: Map<string, string>): BackendAnswers {
  const read = async (path: string) => {
    const text = files.get(path);
    if (text === undefined)
      throw failure("not-found", `${path}: No such file or directory (os error 2)`);
    return text;
  };
  return {
    readTextFile: read,
    readVaultFile: read,
    pathExists: async (path) => files.has(path),
    createFile: async (path) => {
      if (files.has(path))
        throw failure("already-exists", `${path}: File exists (os error 17)`, path);
      files.set(path, "");
    },
    writeTextFile: async (path, content) => void files.set(path, content),
    replaceTextFile: async (path, expected, content) => {
      if ((await read(path)) !== expected)
        throw failure("unknown", `${path}: the note changed on disk; nothing was written`);
      files.set(path, content);
    },
  };
}
