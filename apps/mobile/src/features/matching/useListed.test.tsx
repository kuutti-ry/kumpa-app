import { act, renderHook } from "@testing-library/react-native";
import { deferred } from "@/test/deferred";
import { useListed } from "./useListed";

// What the lists of Your choices share, where two reads or a row taken off
// cross: an answer that is no longer the latest changes nothing. What each list
// shows as it loads, fails, and is read again is ChoicesScreen.test.tsx's.

const { __focus: focus } = jest.requireMock("expo-router") as { __focus: () => void };

type Read = ReturnType<typeof deferred<string[]>>;
/** A list whose every read waits for the test, the earliest first. */
async function listed() {
  const reads: Read[] = [];
  const fetchList = () => {
    const read = deferred<string[]>();
    reads.push(read);
    return read.promise;
  };
  const { result } = await renderHook(() => useListed(fetchList));
  return { reads, list: () => result.current };
}
const again = () => act(async () => focus());

describe("useListed", () => {
  it.each([
    ["an answer", (read: Read) => read.resolve(["Henna"])],
    ["a failure", (read: Read) => read.reject(new Error("gone"))],
  ])("leaves the later read's list when the earlier one ends last with %s", async (_, end) => {
    const { reads, list } = await listed();
    await again();
    await act(async () => reads[1]?.resolve(["Katja"]));
    expect(list().view).toEqual({ status: "ready", items: ["Katja"] });

    await act(async () => end(reads[0] as Read));
    expect(list().view).toEqual({ status: "ready", items: ["Katja"] });
  });

  it("does not call a list failed while a later read of it is on its way", async () => {
    const { reads, list } = await listed();
    await again();
    await act(async () => reads[0]?.reject(new Error("gone")));
    expect(list().view).toEqual({ status: "loading" });
    await act(async () => reads[1]?.resolve([]));
    expect(list().view).toEqual({ status: "ready", items: [] });
  });

  it("does not bring back somebody taken off while a read was on its way", async () => {
    const { reads, list } = await listed();
    await act(async () => reads[0]?.resolve(["Henna", "Katja"]));
    await again();
    await act(async () => list().keep((name) => name !== "Henna"));
    await act(async () => reads[1]?.resolve(["Henna", "Katja"]));
    expect(list().view).toEqual({ status: "ready", items: ["Katja"] });
  });
});
