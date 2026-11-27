import {
  createMemo,
  createSignal,
  createUniqueId,
  Index,
  Show,
} from "solid-js";
import { Portal } from "solid-js/web";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  GripVertical,
  X,
} from "@/components/lucide-icons";
import { toast } from "solid-sonner";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { createFloatingPanel } from "@/libs/hooks/create-floating-panel";
import {
  createVideoStatistics,
  type VideoStatisticsRow,
} from "@/libs/hooks/video-statistics";
import type { VideoStatsBatch } from "@/libs/domain/video-stats";
import { useVideoDisplay } from "@/routes/home/components/video-display-context";
import { copyText } from "@/libs/utils/copy-text";
import {
  statisticsText,
  type StatisticsMetric,
} from "./video-statistics-format";
import { VideoStatisticsTrend } from "./video-statistics-trend";
import { formatVideoStatisticsOverview } from "./video-statistics-overview";
import {
  formatVideoStatisticsGroups,
  visibleStatisticsMetrics,
} from "./video-statistics-groups";

export function VideoStatisticsOverlay(props: {
  local?: boolean;
  mount?: HTMLElement;
  read: (
    track: MediaStreamTrack,
  ) => Promise<VideoStatsBatch[]>;
  onClose?(): void;
}) {
  const { videoRef, videoTrack } = useVideoDisplay();
  const rows = createVideoStatistics(
    videoTrack,
    videoRef,
    props.read,
    () => props.local === true,
  );
  return (
    <Show when={videoTrack()}>
      <Show
        when={props.mount}
        fallback={
          <StatisticsWindow
            rows={rows()}
            onClose={props.onClose}
          />
        }
      >
        <Portal
          mount={props.mount}
          ref={(container) => {
            container.style.display = "contents";
          }}
        >
          <StatisticsWindow
            rows={rows()}
            onClose={props.onClose}
          />
        </Portal>
      </Show>
    </Show>
  );
}

function StatisticsMetrics(props: {
  metrics: StatisticsMetric[];
}) {
  return (
    <dl>
      <Index each={props.metrics}>
        {(metric) => (
          <div
            class="flex min-w-0 items-center gap-1.5"
            title={metric().description}
          >
            <dt class="min-w-0 flex-1 break-words text-white/50">
              {metric().label}
            </dt>
            <dd
              class="flex min-w-0 items-center justify-end gap-1 font-mono
                tabular-nums"
              classList={{
                "text-white/85": !metric().secondary,
                "text-white/50": metric().secondary,
              }}
            >
              <span class="flex h-4 w-20 min-w-0 items-center">
                <Show when={metric().trend}>
                  {(trend) => (
                    <VideoStatisticsTrend
                      trend={trend()}
                      label={metric().label}
                    />
                  )}
                </Show>
              </span>
              <span class="min-w-[10ch] shrink-0 whitespace-nowrap text-right">
                {metric().value}
              </span>
            </dd>
          </div>
        )}
      </Index>
    </dl>
  );
}

function StatisticsWindow(props: {
  rows: VideoStatisticsRow[];
  onClose?(): void;
}) {
  let boundary!: HTMLDivElement;
  let panel!: HTMLElement;
  let handle!: HTMLButtonElement;
  const bodyId = createUniqueId();
  const [expanded, setExpanded] = createSignal(false);
  const floating = createFloatingPanel({
    boundary: () => boundary,
    panel: () => panel,
    handle: () => handle,
  });
  const rows = createMemo(() =>
    formatVideoStatisticsGroups(props.rows),
  );
  const overview = createMemo(() =>
    formatVideoStatisticsOverview(props.rows),
  );
  const sizingMetrics = createMemo(() => {
    // Reserve ten monospace characters before samples arrive and grow for
    // longer readings.
    const value = overview().reduce(
      (longest, metric) =>
        metric.value.length > longest.length
          ? metric.value
          : longest,
      "1234.5 FPS",
    );
    return [
      "end_to_end",
      "send_latency",
      "send_pre_packetizer",
      "submit_latency",
      "encode_latency",
      "receive_to_decode",
      "receive_to_present",
      "display_wait",
      "buffer",
      "rtt",
      "frame_rate",
      "decode_frame_rate",
      "submitted",
      "encode_frame_rate",
      "one_percent_low_short",
      "bitrate",
      "total_bitrate",
    ].map((label) => ({
      label: t(`video.statistics.${label}`),
      value,
    }));
  });
  const detailLabel = () =>
    t(
      expanded()
        ? "video.statistics.hide_details"
        : "video.statistics.show_details",
    );
  const copy = async () => {
    const text = [
      `${t("video.statistics.title")} · ${new Date().toISOString()}`,
      ...rows().map(statisticsText),
      JSON.stringify(props.rows, null, 2),
    ].join("\n\n");
    if (await copyText(text))
      toast.success(t("common.notification.copy_success"));
  };
  const stop = (event: Event) => event.stopPropagation();
  return (
    <div
      ref={boundary}
      class="pointer-events-none absolute inset-0 z-50"
    >
      <section
        ref={panel}
        role="region"
        aria-label={t("video.statistics.title")}
        data-stream-statistics
        class="pointer-events-auto absolute left-0 top-0 flex
          max-h-[calc(100%-1rem)] w-fit max-w-[calc(100%-1rem)]
          flex-col overflow-hidden rounded-md border border-white/10
          bg-zinc-950/85 text-[10px] leading-4 text-white shadow-md
          backdrop-blur-sm"
        style={{
          transform: `translate3d(${floating.position().x}px, ${floating.position().y}px, 0)`,
        }}
        onPointerDown={stop}
        onPointerMove={stop}
        onPointerUp={stop}
        onPointerCancel={stop}
        onClick={stop}
        onDblClick={stop}
        onContextMenu={stop}
        onWheel={stop}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (
            event.key === "Escape" &&
            !event.isComposing &&
            props.onClose
          ) {
            event.preventDefault();
            props.onClose();
          }
        }}
        onKeyUp={stop}
      >
        <div class="flex shrink-0 items-center border-b border-white/10 p-0.5">
          <button
            ref={handle}
            type="button"
            aria-label={t("video.statistics.move")}
            title={t("video.statistics.move_hint")}
            class="flex min-w-0 flex-1 touch-none select-none items-center
              gap-1 rounded px-1 py-1 text-left font-medium outline-none
              focus-visible:ring-1 focus-visible:ring-white/60"
            style={{
              cursor: floating.dragging()
                ? "grabbing"
                : "grab",
            }}
          >
            <GripVertical
              class="size-3 shrink-0 text-white/40"
              aria-hidden="true"
            />
            <span class="truncate">
              {t("video.statistics.title")}
            </span>
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            class="size-6 rounded text-white/60 hover:bg-white/10
              hover:text-white"
            title={detailLabel()}
            aria-label={detailLabel()}
            aria-expanded={expanded()}
            aria-controls={bodyId}
            onClick={() => setExpanded((value) => !value)}
          >
            <Show
              when={expanded()}
              fallback={
                <ChevronDown
                  class="size-3"
                  aria-hidden="true"
                />
              }
            >
              <ChevronUp
                class="size-3"
                aria-hidden="true"
              />
            </Show>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            class="size-6 rounded text-white/60 hover:bg-white/10
              hover:text-white"
            title={t("video.statistics.copy")}
            aria-label={t("video.statistics.copy")}
            disabled={!rows().length}
            onClick={() => void copy()}
          >
            <Copy class="size-3" aria-hidden="true" />
          </Button>
          <Show when={props.onClose}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              class="size-6 rounded text-white/60 hover:bg-white/10
                hover:text-white"
              title={t("common.action.close")}
              aria-label={t("common.action.close")}
              onClick={() => props.onClose?.()}
            >
              <X class="size-3" aria-hidden="true" />
            </Button>
          </Show>
        </div>
        <div
          aria-hidden="true"
          class="invisible h-0 shrink-0 overflow-hidden px-2"
        >
          <StatisticsMetrics metrics={sizingMetrics()} />
        </div>
        <div
          id={bodyId}
          class="min-h-0 overflow-y-auto overscroll-contain
            [contain:inline-size]"
        >
          <Show
            when={rows().length}
            fallback={
              <p class="px-2 py-2 text-white/50">
                {t("video.statistics.waiting")}
              </p>
            }
          >
            <div role="group">
              <Show
                when={expanded()}
                fallback={
                  <div class="px-2 pb-1.5 pt-1">
                    <StatisticsMetrics
                      metrics={overview()}
                    />
                  </div>
                }
              >
                <Index each={rows()}>
                  {(row) => (
                    <section
                      aria-label={row().title}
                      class="space-y-1 border-b border-white/10 px-2 py-1.5 last:border-0"
                    >
                      <div class="flex flex-wrap items-baseline justify-between gap-x-2">
                        <h3 class="min-w-0 break-words font-medium text-white/75">
                          {row().title}
                        </h3>
                        <span class="font-mono text-[9px] text-white/45">
                          {[row().codec, row().resolution]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      <StatisticsMetrics
                        metrics={visibleStatisticsMetrics(
                          row(),
                        )}
                      />
                    </section>
                  )}
                </Index>
              </Show>
            </div>
          </Show>
        </div>
      </section>
    </div>
  );
}
