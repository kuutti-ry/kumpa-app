/** The stand-in of expo-audio that jest.setup.js gives every test: what the microphone hears, and the players made. */
export type FakePlayer = {
  replace: jest.Mock;
  play: jest.Mock;
  pause: jest.Mock;
  seekTo: jest.Mock;
  /** A status of the player's, as its events bring them. */
  tell: (
    status: Partial<{
      currentTime: number;
      playing: boolean;
      isBuffering: boolean;
      didJustFinish: boolean;
      error: string | null;
    }>,
  ) => void;
};

export type FakeAudio = {
  /** `stream` is null where the platform has none; the one last opened otherwise. */
  mic: {
    stream?: { start: jest.Mock; stop: jest.Mock; release: jest.Mock } | null;
    on: boolean;
    /** A start waits for this. */
    opening: Promise<void> | null;
    /** What the next start fails with. */
    refused: Error | null;
  };
  players: FakePlayer[];
  last: () => FakePlayer | undefined;
  /** A piece of sound, heard only while the microphone is open. */
  hear: (samples: readonly number[], sampleRate?: number, channels?: number) => void;
  reset: () => void;
};

/** expo-audio as a test sees it: the module's functions, and the stand-in itself. */
export const fakeAudio = () =>
  jest.requireMock("expo-audio") as {
    __audio: FakeAudio;
    requestRecordingPermissionsAsync: jest.Mock;
    setAudioModeAsync: jest.Mock;
  };
