import { createHash } from "node:crypto";
import { File } from "expo-file-system";

const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, unknown>;
};

/** What the phone's own `File.md5` answers of a file that holds `content`. */
export const fingerprintOf = (content: string) => createHash("md5").update(content).digest("hex");

/**
 * Has the fake files tell their fingerprint (`md5`) as the phone's do: by what
 * is in them, so two copies of one picture have the same, and none for a file
 * that is not there. Only where a test asks for it: elsewhere every picture
 * holds the same word, and would be taken for the one before it.
 */
export function installFingerprints(): void {
  Object.defineProperty(File.prototype, "md5", {
    configurable: true,
    get(this: File) {
      return files.has(this.uri) ? fingerprintOf(String(files.get(this.uri))) : null;
    },
  });
}

export function removeFingerprints(): void {
  Reflect.deleteProperty(File.prototype, "md5");
}
