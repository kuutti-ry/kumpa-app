import { within } from "./within";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const pending = () => new Promise<string>(() => undefined);

describe("within", () => {
  it("gives what the work gives, and leaves no timer behind", async () => {
    await expect(within(1_000, Promise.resolve("done"))).resolves.toBe("done");
    expect(jest.getTimerCount()).toBe(0);
  });

  it("fails as the work fails, and leaves no timer behind", async () => {
    await expect(within(1_000, Promise.reject(new Error("refused")))).rejects.toThrow("refused");
    expect(jest.getTimerCount()).toBe(0);
  });

  it("gives null at the limit and not before", async () => {
    const given = jest.fn();
    void within(1_000, pending()).then(given);
    await jest.advanceTimersByTimeAsync(999);
    expect(given).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(given).toHaveBeenCalledWith(null);
  });
});
