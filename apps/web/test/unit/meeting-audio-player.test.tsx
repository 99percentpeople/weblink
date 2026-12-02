// @vitest-environment jsdom
import { cleanup, render } from "@solidjs/testing-library";
import { reconcile } from "solid-js/store";
import { createSignal, Show } from "solid-js";
import { createAudioPlayer } from "@/libs/state/create-audio-player";
import { AudioPlayerView } from "@/components/app/audio-player";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AudioPlayerProvider } from "../support/audio-player-provider";
import { useAudioPlayer } from "@/libs/state/audio-player-context";
import {
  setAppState,
  type ClientInfo,
} from "@/libs/state/app-state";

vi.mock("@/libs/state/app-state", async () => {
  const { createStore } = await import("solid-js/store");
  const [appState, setAppState] = createStore({
    session: { clientViewData: {} },
  });
  return { appState, setAppState };
});
let nextTrackId = 0;
class Track extends EventTarget {
  id = `audio-${++nextTrackId}`;
  kind = "audio";
  readyState = "live";
  enabled = true;
  end() {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
}
class Stream extends EventTarget {
  constructor(readonly tracks: MediaStreamTrack[] = []) {
    super();
  }
  getAudioTracks() {
    return this.tracks.filter(
      (track) => track.kind === "audio",
    );
  }
  getVideoTracks() {
    return this.tracks.filter(
      (track) => track.kind === "video",
    );
  }
  add(track: MediaStreamTrack) {
    this.tracks.push(track);
    this.dispatchEvent(new Event("addtrack"));
  }
}
const track = () =>
  new Track() as unknown as MediaStreamTrack;
const connect = (stream: Stream) =>
  setAppState("session", "clientViewData", {
    alice: {
      clientId: "alice",
      name: "Alice",
      stream: stream as unknown as MediaStream,
    } as ClientInfo,
  });
const flush = () =>
  new Promise((resolve) => setTimeout(resolve, 0));
const outputs = (container: HTMLElement) =>
  [...container.querySelectorAll("audio")].filter(
    (element) => element.srcObject,
  );
const output = (container: HTMLElement) =>
  outputs(container)[0];
const originalSinkDescriptor =
  Object.getOwnPropertyDescriptor(
    HTMLMediaElement.prototype,
    "setSinkId",
  );
const installSink = (
  implementation:
    | ((id: string) => Promise<void>)
    | undefined,
) => {
  Object.defineProperty(
    HTMLMediaElement.prototype,
    "setSinkId",
    {
      configurable: true,
      writable: true,
      value: implementation,
    },
  );
};
const deferred = () => {
  let resolve!: () => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<void>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
};
let player!: ReturnType<typeof useAudioPlayer>;
function Consumer() {
  player = useAudioPlayer();
  return <span />;
}
function setup() {
  return render(() => (
    <AudioPlayerProvider>
      <Consumer />
    </AudioPlayerProvider>
  ));
}
beforeEach(() => {
  installSink(undefined);
  vi.stubGlobal("MediaStream", Stream);
  setAppState("session", "clientViewData", reconcile({}));
  vi.spyOn(
    HTMLMediaElement.prototype,
    "play",
  ).mockResolvedValue();
  vi.spyOn(
    HTMLMediaElement.prototype,
    "pause",
  ).mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalSinkDescriptor)
    Object.defineProperty(
      HTMLMediaElement.prototype,
      "setSinkId",
      originalSinkDescriptor,
    );
  else
    Reflect.deleteProperty(
      HTMLMediaElement.prototype,
      "setSinkId",
    );
});

describe("meeting audio output selection", () => {
  it("rolls back successful renderers when another output switch fails", async () => {
    const mic = track(),
      screen = track();
    const selected = new Map<HTMLMediaElement, string>();
    const denied = new DOMException(
      "missing output",
      "NotFoundError",
    );
    installSink(async function (
      this: HTMLMediaElement,
      id: string,
    ) {
      if (
        id === "missing" &&
        (
          this.srcObject as MediaStream | null
        )?.getAudioTracks()[0] === screen
      )
        throw denied;
      selected.set(this, id);
    });
    connect(new Stream([mic, screen]));
    const view = setup();
    await flush();
    await player.setOutputDevice("speaker-1");
    await expect(
      player.setOutputDevice("missing"),
    ).rejects.toBe(denied);
    expect(player.outputDeviceId()).toBe("speaker-1");
    expect([...selected.values()]).toEqual([
      "speaker-1",
      "speaker-1",
      "speaker-1",
    ]);
    expect(player.playState()).toBe(true);
    expect(outputs(view.container)).toHaveLength(2);
    await player.setOutputDevice("speaker-2");
    expect(
      [...selected.values()].every(
        (id) => id === "speaker-2",
      ),
    ).toBe(true);
  });

  it("routes a newly received track after a pending selection before playing it", async () => {
    const pending = deferred();
    const selected = new Map<HTMLMediaElement, string>();
    installSink(async function (
      this: HTMLMediaElement,
      id: string,
    ) {
      if (id === "speaker-2") await pending.promise;
      selected.set(this, id);
    });
    const first = track(),
      added = track();
    const stream = new Stream([first]);
    connect(stream);
    const view = setup();
    await flush();
    await player.setOutputDevice("speaker-1");
    const selection = player.setOutputDevice("speaker-2");
    await flush();
    const playingOn: (string | undefined)[] = [];
    vi.mocked(
      HTMLMediaElement.prototype.play,
    ).mockImplementation(function (this: HTMLMediaElement) {
      playingOn.push(selected.get(this));
      return Promise.resolve();
    });
    stream.add(added);
    await flush();
    expect(playingOn).toEqual([]);
    pending.resolve();
    await selection;
    await flush();
    expect(playingOn).toEqual(["speaker-2"]);
    expect(
      outputs(view.container).every(
        (element) => selected.get(element) === "speaker-2",
      ),
    ).toBe(true);
    expect(player.outputBusy()).toBe(false);
    expect(player.playState()).toBe(true);
  });

  it("ignores an output failure from a track removed during device selection", async () => {
    const removed = track(),
      retained = track();
    const pending = deferred();
    installSink(function (this: HTMLMediaElement) {
      return (
        this.srcObject as MediaStream | null
      )?.getAudioTracks()[0] === removed
        ? pending.promise
        : Promise.resolve();
    });
    connect(new Stream([removed, retained]));
    setup();
    await flush();
    const operation = player.setOutputDevice("speaker-2");
    await flush();
    (removed as unknown as Track).end();
    pending.reject(
      new DOMException("detached", "AbortError"),
    );
    await operation;
    expect(player.outputDeviceId()).toBe("speaker-2");
    expect(player.playState()).toBe(true);
  });

  it("keeps a failed rollback silent until its selected output can be restored", async () => {
    const mic = track(),
      screen = track();
    let rollbackFails = false;
    installSink(async function (
      this: HTMLMediaElement,
      id: string,
    ) {
      const source = (
        this.srcObject as MediaStream | null
      )?.getAudioTracks()[0];
      if (
        (id === "missing" && source === screen) ||
        (rollbackFails &&
          id === "speaker-1" &&
          source === mic)
      )
        throw new DOMException(
          "device unavailable",
          "NotFoundError",
        );
    });
    connect(new Stream([mic, screen]));
    setup();
    await flush();
    await player.setOutputDevice("speaker-1");
    rollbackFails = true;
    await expect(
      player.setOutputDevice("missing"),
    ).rejects.toMatchObject({ name: "NotFoundError" });
    expect(player.outputDeviceId()).toBe("speaker-1");
    expect(player.playState()).toBe(false);
    rollbackFails = false;
    player.setPlay(true);
    await flush();
    expect(player.playState()).toBe(true);
  });

  it("rebinds a replaced view without losing tracks, source mute or the selected speaker", async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    installSink(sink);
    const received = track();
    connect(new Stream([received]));
    let show!: (visible: boolean) => void;
    let controller!: ReturnType<typeof createAudioPlayer>;
    const view = render(() => {
      controller = createAudioPlayer();
      const [visible, setVisible] = createSignal(true);
      show = setVisible;
      return (
        <Show when={visible()}>
          <AudioPlayerView player={controller} />
        </Show>
      );
    });
    await flush();
    const original = output(view.container);
    const stream = original.srcObject;
    await controller.value.setOutputDevice("speaker-2");
    controller.value.setPeerMuted("alice", true);
    show(false);
    expect(original.srcObject).toBeNull();
    show(true);
    await flush();
    const replacement = output(view.container);
    expect(replacement).not.toBe(original);
    expect(replacement.srcObject).toBe(stream);
    expect(controller.value.outputDeviceId()).toBe(
      "speaker-2",
    );
    expect(sink.mock.contexts.at(-1)).toBe(replacement);
    expect(sink).toHaveBeenLastCalledWith("speaker-2");
    expect(controller.value.isPeerMuted("alice")).toBe(
      true,
    );
    expect(received.enabled).toBe(false);
    expect(received.readyState).toBe("live");
    expect(controller.value.playState()).toBe(true);
    controller.onPause(original);
    controller.detach(original);
    expect(controller.value.playState()).toBe(true);
    expect(replacement.srcObject).toBe(stream);
    view.unmount();
    expect(replacement.srcObject).toBeNull();
    await expect(
      controller.value.setOutputDevice(""),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("selects output without audio and keeps it for later tracks and reconnects", async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    installSink(sink);
    const view = setup();
    const audio = view.container.querySelector("audio")!;
    expect(player.outputSupported()).toBe(true);
    expect(player.outputDeviceId()).toBe("");
    expect(player.outputBusy()).toBe(false);
    expect(player.hasAudio()).toBe(false);
    const operation = player.setOutputDevice("speaker-2");
    expect(player.outputBusy()).toBe(true);
    expect(player.outputDeviceId()).toBe("");
    await operation;
    expect(sink).toHaveBeenCalledWith("speaker-2");
    expect(sink.mock.contexts[0]).toBe(audio);
    expect(player.outputDeviceId()).toBe("speaker-2");
    expect(player.outputBusy()).toBe(false);
    connect(new Stream([track()]));
    await flush();
    connect(new Stream([track()]));
    await flush();
    expect(sink).toHaveBeenCalledTimes(3);
    expect(player.outputDeviceId()).toBe("speaker-2");
    expect(player.playState()).toBe(true);
    expect(sink.mock.contexts).toContain(
      output(view.container),
    );
    await player.setOutputDevice("");
    expect(sink).toHaveBeenLastCalledWith("");
    expect(player.outputDeviceId()).toBe("");
  });

  it("preserves playback and global mute while switching output", async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    installSink(sink);
    connect(new Stream([track()]));
    setup();
    await flush();
    const plays = vi.mocked(HTMLMediaElement.prototype.play)
      .mock.calls.length;
    const pauses = vi.mocked(
      HTMLMediaElement.prototype.pause,
    ).mock.calls.length;
    await player.setOutputDevice("speaker-1");
    expect(player.playState()).toBe(true);
    expect(
      HTMLMediaElement.prototype.play,
    ).toHaveBeenCalledTimes(plays);
    expect(
      HTMLMediaElement.prototype.pause,
    ).toHaveBeenCalledTimes(pauses);
    player.setPlay(false);
    const mutedPauses = vi.mocked(
      HTMLMediaElement.prototype.pause,
    ).mock.calls.length;
    await player.setOutputDevice("speaker-2");
    expect(player.playState()).toBe(false);
    expect(
      HTMLMediaElement.prototype.play,
    ).toHaveBeenCalledTimes(plays);
    expect(
      HTMLMediaElement.prototype.pause,
    ).toHaveBeenCalledTimes(mutedPauses);
    connect(new Stream([track()]));
    await flush();
    expect(player.playState()).toBe(false);
    expect(player.outputDeviceId()).toBe("speaker-2");
  });

  it("keeps the previous selection on failure and allows a later request", async () => {
    const denied = new DOMException(
      "permission denied",
      "NotAllowedError",
    );
    const sink = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(denied)
      .mockResolvedValue(undefined);
    installSink(sink);
    setup();
    await player.setOutputDevice("speaker-1");
    await expect(
      player.setOutputDevice("denied"),
    ).rejects.toBe(denied);
    expect(player.outputDeviceId()).toBe("speaker-1");
    expect(player.outputBusy()).toBe(false);
    await player.setOutputDevice("speaker-2");
    expect(player.outputDeviceId()).toBe("speaker-2");
  });

  it("serializes rapid selections and stays busy until every request settles", async () => {
    const first = deferred(),
      second = deferred();
    const sink = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    installSink(sink);
    setup();
    const firstOperation =
      player.setOutputDevice("speaker-1");
    const secondOperation =
      player.setOutputDevice("speaker-2");
    await flush();
    expect(sink).toHaveBeenCalledTimes(1);
    expect(player.outputDeviceId()).toBe("");
    first.resolve();
    await firstOperation;
    await flush();
    expect(sink).toHaveBeenCalledTimes(2);
    expect(sink).toHaveBeenLastCalledWith("speaker-2");
    expect(player.outputDeviceId()).toBe("speaker-1");
    expect(player.outputBusy()).toBe(true);
    second.resolve();
    await secondOperation;
    expect(player.outputDeviceId()).toBe("speaker-2");
    expect(player.outputBusy()).toBe(false);
  });

  it("continues queued selections when an earlier request rejects", async () => {
    const first = deferred();
    const denied = new DOMException(
      "not found",
      "NotFoundError",
    );
    const sink = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue(undefined);
    installSink(sink);
    setup();
    const failed = player
      .setOutputDevice("removed")
      .catch((error) => error);
    const succeeding = player.setOutputDevice("available");
    await flush();
    first.reject(denied);
    expect(await failed).toBe(denied);
    await succeeding;
    expect(sink.mock.calls.map(([id]) => id)).toEqual([
      "removed",
      "available",
    ]);
    expect(player.outputDeviceId()).toBe("available");
    expect(player.outputBusy()).toBe(false);
  });

  it("only accepts the system default when setSinkId is unavailable", async () => {
    setup();
    expect(player.outputSupported()).toBe(false);
    await player.setOutputDevice("");
    await expect(
      player.setOutputDevice("speaker-1"),
    ).rejects.toMatchObject({ name: "NotSupportedError" });
    expect(player.outputDeviceId()).toBe("");
    expect(player.outputBusy()).toBe(false);
  });

  it("ignores late native completion and cancels queued requests after unmount", async () => {
    const first = deferred();
    const sink = vi
      .fn()
      .mockImplementation(() => first.promise);
    installSink(sink);
    const view = setup();
    const pending = player
      .setOutputDevice("speaker-1")
      .catch((error) => error);
    const queued = player
      .setOutputDevice("speaker-2")
      .catch((error) => error);
    await flush();
    expect(sink).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(player.outputBusy()).toBe(false);
    first.resolve();
    expect(await pending).toMatchObject({
      name: "AbortError",
    });
    expect(await queued).toMatchObject({
      name: "AbortError",
    });
    expect(player.outputDeviceId()).toBe("");
    expect(player.outputBusy()).toBe(false);
    expect(sink).toHaveBeenCalledTimes(1);
    await expect(
      player.setOutputDevice("speaker-3"),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("meeting audio playback", () => {
  it("retains each renderer when another track is added, reordered or removed", async () => {
    const first = track(),
      second = track();
    const media = new Stream([first]);
    connect(media);
    const view = setup();
    await flush();
    const original = output(view.container);
    const stream = original.srcObject;
    media.add(second);
    await flush();
    const added = outputs(view.container)[1];
    connect(new Stream([second, first]));
    await flush();
    expect(outputs(view.container)).toEqual([
      added,
      original,
    ]);
    expect(original.srcObject).toBe(stream);
    expect(
      HTMLMediaElement.prototype.play,
    ).toHaveBeenCalledTimes(2);
    (first as unknown as Track).end();
    expect(original.srcObject).toBeNull();
    expect(outputs(view.container)).toEqual([added]);
    expect(player.playState()).toBe(true);
    expect(second.readyState).toBe("live");
  });

  it("retries only blocked audio when some tracks are already playing", async () => {
    vi.mocked(HTMLMediaElement.prototype.play)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        new DOMException(
          "autoplay blocked",
          "NotAllowedError",
        ),
      )
      .mockResolvedValue(undefined);
    connect(new Stream([track(), track()]));
    const view = setup();
    await flush();
    const [first, blocked] = outputs(view.container);
    expect(player.playState()).toBe(false);
    player.setPlay(true);
    await flush();
    expect(player.playState()).toBe(true);
    expect(
      vi.mocked(HTMLMediaElement.prototype.play).mock
        .contexts,
    ).toEqual([first, blocked, blocked]);
  });

  it("ignores pending playback from removed tracks and cannot undo global mute", async () => {
    const pending = deferred();
    vi.mocked(
      HTMLMediaElement.prototype.play,
    ).mockReturnValueOnce(pending.promise);
    const first = track(),
      second = track();
    connect(new Stream([first, second]));
    const view = setup();
    await flush();
    const removed = output(view.container);
    expect(player.playState()).toBe(false);
    (first as unknown as Track).end();
    expect(player.playState()).toBe(true);
    player.setPlay(false);
    pending.resolve();
    await flush();
    expect(player.playState()).toBe(false);
    expect(removed.srcObject).toBeNull();
    expect(outputs(view.container)).toHaveLength(1);
    const pauses = vi.mocked(
      HTMLMediaElement.prototype.pause,
    ).mock.calls.length;
    output(view.container).dispatchEvent(
      new Event("playing"),
    );
    expect(
      HTMLMediaElement.prototype.pause,
    ).toHaveBeenCalledTimes(pauses + 1);
    expect(player.playState()).toBe(false);
  });

  it("controls microphone and screen groups independently while member mute still applies to every source", async () => {
    const mic = track(),
      shared1 = track(),
      shared2 = track();
    connect(new Stream([mic, shared1, shared2]));
    setAppState("session", "clientViewData", "alice", {
      audioSources: [
        { mid: "1", kind: "microphone" },
        { mid: "3", kind: "screen", videoMid: "2" },
        { mid: "5", kind: "screen", videoMid: "4" },
      ],
      audioTracks: [
        { mid: "1", trackId: mic.id },
        { mid: "3", trackId: shared1.id },
        { mid: "5", trackId: shared2.id },
      ],
      videoTracks: [
        { mid: "2", trackId: "screen-1" },
        { mid: "4", trackId: "screen-2" },
      ],
    });
    const view = setup();
    await flush();
    const originalOutput = output(view.container).srcObject;
    const microphoneId = JSON.stringify(["alice", null]);
    const firstScreenId = JSON.stringify([
      "alice",
      "screen-1",
    ]);
    player.setSourceMuted("alice", firstScreenId, true);
    expect([
      mic.enabled,
      shared1.enabled,
      shared2.enabled,
    ]).toEqual([true, false, true]);
    expect(player.isPeerMuted("alice")).toBe(false);
    player.setSourceMuted("alice", microphoneId, true);
    expect([
      mic.enabled,
      shared1.enabled,
      shared2.enabled,
    ]).toEqual([false, false, true]);
    player.setPeerMuted("alice", true);
    expect([
      mic.enabled,
      shared1.enabled,
      shared2.enabled,
    ]).toEqual([false, false, false]);
    player.setSourceMuted("alice", firstScreenId, false);
    expect([
      mic.enabled,
      shared1.enabled,
      shared2.enabled,
    ]).toEqual([false, true, false]);
    expect(player.isPeerMuted("alice")).toBe(false);
    player.setPlay(false);
    player.setPeerMuted("alice", false);
    expect([
      mic.enabled,
      shared1.enabled,
      shared2.enabled,
    ]).toEqual([true, true, true]);
    expect(player.playState()).toBe(false);
    expect(output(view.container).srcObject).toBe(
      originalOutput,
    );
    player.setSourceMuted("alice", microphoneId, true);
    const replacementMic = track();
    // SessionService updates the stream without replacing peer metadata.
    setAppState(
      "session",
      "clientViewData",
      "alice",
      "stream",
      new Stream([
        replacementMic,
        shared1,
        shared2,
      ]) as unknown as MediaStream,
    );
    expect([
      replacementMic.enabled,
      shared1.enabled,
      shared2.enabled,
    ]).toEqual([false, true, true]);
    setAppState(
      "session",
      "clientViewData",
      "alice",
      "audioTracks",
      [
        { mid: "1", trackId: replacementMic.id },
        { mid: "3", trackId: shared1.id },
        { mid: "5", trackId: shared2.id },
      ],
    );
    expect([
      replacementMic.enabled,
      shared1.enabled,
      shared2.enabled,
    ]).toEqual([false, true, true]);
    expect(player.playState()).toBe(false);
  });

  it("reapplies source mute when audio metadata arrives after its received track", () => {
    const mic = track(),
      shared = track();
    connect(new Stream([mic, shared]));
    setup();
    player.setSourceMuted(
      "alice",
      JSON.stringify(["alice", "screen"]),
      true,
    );
    expect(shared.enabled).toBe(true);
    setAppState("session", "clientViewData", "alice", {
      audioSources: [
        { mid: "3", kind: "screen", videoMid: "2" },
      ],
      audioTracks: [{ mid: "3", trackId: shared.id }],
      videoTracks: [{ mid: "2", trackId: "screen" }],
    });
    expect(shared.enabled).toBe(false);
    expect(mic.enabled).toBe(true);
  });

  it("mutes only the chosen member, keeps new and reconnected tracks muted, and preserves global mute when unmuting", async () => {
    const microphone = track(),
      sharedAudio = track(),
      other = track();
    const stream = new Stream([microphone, sharedAudio]);
    connect(stream);
    setAppState("session", "clientViewData", "bob", {
      clientId: "bob",
      name: "Bob",
      stream: new Stream([other]) as unknown as MediaStream,
    } as ClientInfo);
    const view = setup();
    await flush();
    const originalOutput = output(view.container).srcObject;
    expect(player.hasPeerAudio("alice")).toBe(true);
    player.setPeerMuted("alice", true);
    expect(microphone.enabled).toBe(false);
    expect(sharedAudio.enabled).toBe(false);
    expect(other.enabled).toBe(true);
    expect(player.isPeerMuted("alice")).toBe(true);
    expect(player.isPeerMuted("bob")).toBe(false);
    expect(output(view.container).srcObject).toBe(
      originalOutput,
    );
    const added = track();
    stream.add(added);
    expect(added.enabled).toBe(false);
    player.setPlay(false);
    setAppState(
      "session",
      "clientViewData",
      "alice",
      undefined!,
    );
    expect(player.hasPeerAudio("alice")).toBe(false);
    const replacement = track();
    connect(new Stream([replacement]));
    expect(replacement.enabled).toBe(false);
    expect(player.hasPeerAudio("alice")).toBe(true);
    player.setPeerMuted("alice", false);
    expect(replacement.enabled).toBe(true);
    expect(other.enabled).toBe(true);
    expect(player.playState()).toBe(false);
  });

  it("preserves global mute across remote track replacement and reconnect", async () => {
    connect(new Stream([track()]));
    const view = setup();
    await flush();
    expect(player.playState()).toBe(true);
    player.setPlay(false);
    const plays = vi.mocked(HTMLMediaElement.prototype.play)
      .mock.calls.length;
    connect(new Stream([track()]));
    await flush();
    expect(player.playState()).toBe(false);
    expect(
      HTMLMediaElement.prototype.play,
    ).toHaveBeenCalledTimes(plays);
    setAppState(
      "session",
      "clientViewData",
      "alice",
      undefined!,
    );
    expect(player.hasAudio()).toBe(false);
    connect(new Stream([track()]));
    await flush();
    expect(
      HTMLMediaElement.prototype.play,
    ).toHaveBeenCalledTimes(plays);
    player.setPlay(true);
    await flush();
    expect(player.playState()).toBe(true);
    expect(output(view.container)?.srcObject).toBeTruthy();
  });

  it("lets an explicit gesture retry blocked autoplay", async () => {
    vi.mocked(
      HTMLMediaElement.prototype.play,
    ).mockRejectedValueOnce(
      new DOMException("blocked", "NotAllowedError"),
    );
    connect(new Stream([track()]));
    setup();
    await flush();
    expect(player.playState()).toBe(false);
    player.setPlay(true);
    await flush();
    expect(
      HTMLMediaElement.prototype.play,
    ).toHaveBeenCalledTimes(2);
    expect(player.playState()).toBe(true);
  });

  it("retries only autoplay-denied tracks on a tap and stops listening after playback starts", async () => {
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    play
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        new DOMException("blocked", "NotAllowedError"),
      );
    connect(new Stream([track(), track()]));
    const view = setup();
    await flush();
    const [playing, blocked] = outputs(view.container);
    document.body.click();
    expect(play.mock.contexts).toEqual([
      playing,
      blocked,
      blocked,
    ]);
    await flush();
    expect(player.playState()).toBe(true);
    document.body.click();
    expect(play).toHaveBeenCalledTimes(3);
  });

  it.each(["pause", "detach"] as const)(
    "cancels pending gesture recovery on %s",
    async (action) => {
      const play = vi.mocked(
        HTMLMediaElement.prototype.play,
      );
      play.mockRejectedValueOnce(
        new DOMException("blocked", "NotAllowedError"),
      );
      connect(new Stream([track()]));
      const view = setup();
      await flush();
      if (action === "pause") player.setPlay(false);
      else view.unmount();
      document.body.click();
      expect(play).toHaveBeenCalledTimes(1);
    },
  );

  it("ignores detached streams and releases playback on unmount", async () => {
    const oldStream = new Stream([track()]);
    connect(oldStream);
    const view = setup();
    await flush();
    const activeTrack = track();
    connect(new Stream([activeTrack]));
    await flush();
    const audio = output(view.container);
    oldStream.add(track());
    await flush();
    expect(
      (audio.srcObject as unknown as Stream).tracks,
    ).toEqual([activeTrack]);
    const plays = vi.mocked(HTMLMediaElement.prototype.play)
      .mock.calls.length;
    view.unmount();
    oldStream.add(track());
    await flush();
    expect(audio.srcObject).toBeNull();
    expect(
      HTMLMediaElement.prototype.play,
    ).toHaveBeenCalledTimes(plays);
  });

  it("removes ended audio and ignores non-audio addtrack events", async () => {
    const active = track();
    const media = new Stream([active]);
    connect(media);
    setup();
    await flush();
    const plays = vi.mocked(HTMLMediaElement.prototype.play)
      .mock.calls.length;
    media.add({
      kind: "video",
      readyState: "live",
    } as MediaStreamTrack);
    await flush();
    expect(
      HTMLMediaElement.prototype.play,
    ).toHaveBeenCalledTimes(plays);
    (active as unknown as Track).end();
    expect(player.hasAudio()).toBe(false);
    expect(player.playState()).toBe(false);
  });
});

it("plays native screen audio and applies screen mute independently of the microphone", async () => {
  const microphone = track();
  const system = track();
  const video = Object.assign(track(), { kind: "video" });
  connect(new Stream([microphone]));
  setAppState(
    "session",
    "clientViewData",
    "alice",
    "nativeScreenStream",
    new Stream([video, system]) as unknown as MediaStream,
  );
  const view = setup();
  await flush();
  const [microphonePlayer, systemPlayer] = outputs(
    view.container,
  );
  expect(
    outputs(view.container).map((element) =>
      (element.srcObject as MediaStream).getAudioTracks(),
    ),
  ).toEqual([[microphone], [system]]);
  player.setSourceMuted(
    "alice",
    JSON.stringify(["alice", video.id]),
    true,
  );
  expect(system.enabled).toBe(false);
  expect(microphone.enabled).toBe(true);
  player.setSourceMuted(
    "alice",
    JSON.stringify(["alice", video.id]),
    false,
  );
  expect(system.enabled).toBe(true);
  setAppState(
    "session",
    "clientViewData",
    "alice",
    "stream",
    undefined,
  );
  await flush();
  expect(player.hasPeerAudio("alice")).toBe(true);
  expect(microphonePlayer.srcObject).toBeNull();
  expect(outputs(view.container)).toEqual([systemPlayer]);
  expect(
    (
      systemPlayer.srcObject as MediaStream
    ).getAudioTracks(),
  ).toEqual([system]);
  setAppState(
    "session",
    "clientViewData",
    "alice",
    "nativeScreenStream",
    undefined,
  );
  await flush();
  expect(player.hasAudio()).toBe(false);
});
