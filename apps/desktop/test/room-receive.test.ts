import { afterEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Channel } from "@tauri-apps/api/core";
import type { NativePresentation } from "../src/presentation";
import { createRoomTransport } from "../src/room/connection";

afterEach(() => clearMocks());

it("exposes only the screen's RTP before GPU readiness and reports its native output failure once", async () => {
  let events!: Channel<unknown>;
  const inbound = (mid: string) => ({
    type: "inbound-rtp",
    id: "rtp-" + mid,
    mid,
    kind: "video",
    bytesReceived: 1400,
    framesDecoded: 0,
  });
  mockIPC((command, args) => {
    const { events: channel, operation } = args as {
      events?: Channel<unknown>;
      operation?: { type: string };
    };
    if (command === "room_open") events = channel!;
    if (operation?.type === "stats")
      return [inbound("1"), inbound("2")];
  });
  const track = Object.assign(new EventTarget(), {
    kind: "video",
  });
  let rejectReady!: (error: Error) => void;
  const surface = {
    stream: {
      getVideoTracks: () => [track],
      getTracks: () => [track],
    },
    open: async () => {},
    ready: new Promise<void>((_, reject) => {
      rejectReady = reject;
    }),
    stats: vi.fn(),
    close: vi.fn(() =>
      rejectReady(new Error("surface closed")),
    ),
  };
  const transport = createRoomTransport({
    create: () => surface,
  } as unknown as NativePresentation);
  const pc = transport.create({}, "peer");
  const published = vi.fn();
  const errors: string[] = [];
  pc.addEventListener("track", published);
  pc.addEventListener("error", (e) =>
    errors.push((e as ErrorEvent).error.message),
  );
  try {
    await vi.waitFor(() => expect(events).toBeDefined());
    events.onmessage({
      type: "track",
      key: 3,
      mid: "1",
      kind: "video",
      streams: ["weblink-screen-display"],
    });
    const [receiver] = pc.getReceivers();
    expect(receiver.roomStreamIds).toEqual([
      "weblink-screen-display",
    ]);
    expect([
      ...(await receiver.getStats()).values(),
    ]).toEqual([inbound("1")]);
    expect(surface.stats).not.toHaveBeenCalled();
    expect(published).not.toHaveBeenCalled();
    events.onmessage({
      type: "media",
      key: 3,
      event: {
        type: "error",
        error: "decoder texture unavailable",
      },
    });
    await vi.waitFor(() =>
      expect(surface.close).toHaveBeenCalledOnce(),
    );
    events.onmessage({ type: "untrack", key: 3 });
    expect(pc.getReceivers()).toEqual([]);
    expect(errors).toEqual([
      "Native room video output failed: decoder texture unavailable",
    ]);
  } finally {
    await pc.close();
  }
});
