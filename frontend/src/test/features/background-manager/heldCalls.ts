import type { Mock } from "vitest";

/** A call to the server that waits for the test. */
export interface HeldCall {
  /** Lets the answer reach the page, after the server has done the work. */
  answer: () => void;
  fail: () => void;
  /** Lets the server do the work, while its answer is still on the way. */
  handle: () => void;
}

/** Makes a mocked repository function do `work` on what the server holds, and lets a test hold back single calls. */
export function serve<TArgs extends unknown[], TResult>(mock: Mock, work: (...args: TArgs) => TResult) {
  const held: { answered: Promise<void>; handled: Promise<void> }[] = [];
  mock.mockImplementation(async (...args: TArgs) => {
    const call = held.shift();
    await call?.handled;
    const result = structuredClone(work(...args));
    await call?.answered;
    return result;
  });
  return function holdNext(): HeldCall {
    let answer = () => {};
    let handle = () => {};
    let fail = () => {};
    const handled = new Promise<void>((resolve, reject) => {
      handle = resolve;
      fail = () => reject(new Error("offline"));
    });
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    held.push({ answered, handled });
    return {
      answer: () => {
        handle();
        answer();
      },
      fail,
      handle,
    };
  };
}
