export function createContextStorage<Context>(): {
  getStore: () => Context | undefined;
  run: <Result>(context: Context, callback: () => Result) => Result;
};
