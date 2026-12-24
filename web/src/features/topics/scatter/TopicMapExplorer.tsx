/* eslint-disable @typescript-eslint/no-use-before-define */
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type TransitionEvent as ReactTransitionEvent,
} from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import { Layer } from "@/src/components/design-system/Layer/Layer";
import { LocateFixed, Maximize2, Minus, Plus, X } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { useElementSize } from "@/src/hooks/useElementSize.pure";
import { usePanZoomGestures } from "@/src/hooks/usePanZoomGestures";
import { cn } from "@/src/utils/tailwind";
import { TopicMapCanvas } from "./TopicMapCanvas";
import styles from "./topic-map.module.css";
import {
  clearTopicMapHover,
  createTopicMapStore,
  finishTopicMapHover,
  getTopicMapHover,
  setTopicMapHover,
  type TopicMapStore,
} from "./topic-map-store";
import {
  fitCamera,
  hitMapNode,
  panCamera,
  prepareMapHover,
  prepareMapTextLabels,
  prepareTopicMap,
  zoomCamera,
  type Camera,
  type MapData,
  type MapTopic,
  type Size,
  type TopicMapModel,
} from "./prepare-topic-map";

const arrowKeyPan: Readonly<
  Record<string, { dx: number; dy: number } | undefined>
> = {
  ArrowLeft: { dx: 80, dy: 0 },
  ArrowRight: { dx: -80, dy: 0 },
  ArrowUp: { dx: 0, dy: 80 },
  ArrowDown: { dx: 0, dy: -80 },
};
const zoomKeyLevels: Readonly<Record<string, number | undefined>> = {
  "+": 0.5,
  "=": 0.5,
  "-": -0.5,
};
const mapKeys = new Set([
  ...Object.keys(arrowKeyPan),
  ...Object.keys(zoomKeyLevels),
  "0",
  "Home",
  "Escape",
]);

export function TopicMapExplorer(props: TopicMapExplorerProps) {
  const [store] = useState(createTopicMapStore);
  const sectionRef = useRef<HTMLElement>(null);
  const fullscreen = useStore(store, (s) => s.isFullscreen);
  const surface = (
    <MapSurface {...props} store={store} sectionRef={sectionRef} />
  );
  // Full screen remounts the surface in the modal layer, above app banners and
  // panels; the store carries the camera across.
  return fullscreen ? <Layer name="modal">{surface}</Layer> : surface;
}

function MapSurface({
  data,
  topics,
  selectedTopic,
  pickedTopic = null,
  onSelectTopic,
  onSelectTrace,
  selectedTraceId,
  matchingTraceIds,
  matchCounts,
  fillContainer = false,
  previewOnSelect = false,
  pinSelection = false,
  store,
  sectionRef,
}: TopicMapExplorerProps & {
  store: TopicMapStore;
  sectionRef: RefObject<HTMLElement | null>;
}) {
  // Projection preparation is independent of the high-frequency camera store.
  const model = useMemo(() => prepareTopicMap(data, topics), [data, topics]);
  const [stageRef, stageSize] = useElementSize<HTMLDivElement>();
  const animationRef = useRef(0);
  // Stays non-zero for the whole gesture, including while a frame is applying.
  const flightRef = useRef(0);
  const nextFlightRef = useRef(0);
  const size = {
    width: stageSize?.width || 960,
    height: stageSize?.height || 560,
  };
  const selectedZone = model.zones.find((zone) => zone.id === selectedTopic);
  const initialCamera = fitCamera(
    selectedZone?.bounds ?? model.bounds,
    model.bounds,
    size,
  );
  const fullscreen = useStore(store, (s) => s.isFullscreen);
  const getCamera = () => {
    const state = store.getState();
    return state.scope === selectedTopic && state.camera
      ? state.camera
      : initialCamera;
  };
  const setCamera = (camera: Camera | null, scope = selectedTopic) => {
    clearTopicMapHover(store);
    store.setState({ camera, scope });
  };
  const cancelFlight = () => {
    const manualFlight = flightRef.current !== 0;
    flightRef.current = 0;
    cancelAnimationFrame(animationRef.current);
    animationRef.current = 0;
    const state = store.getState();
    const frame = state.frame;
    // The painted camera is world-space, so a subpixel stage resize still
    // describes the frame the user is looking at.
    const frameMatches =
      frame?.model === model && frame.readingTopic === selectedTopic;
    const canvasFlight =
      state.isMoving &&
      (state.scope !== selectedTopic || state.camera === null);
    if (frame && frameMatches && (manualFlight || canvasFlight))
      setCamera(frame.camera);
  };
  const flyTo = (target: Camera, scope: string | null, fit = false) => {
    cancelFlight();
    clearTopicMapHover(store);
    const start = getCamera();
    if (store.getState().reducedMotion) {
      setCamera(fit ? null : target, scope);
      return;
    }
    const flightId = ++nextFlightRef.current;
    flightRef.current = flightId;
    const started = performance.now();
    const step = (now: number) => {
      if (flightRef.current !== flightId) return;
      animationRef.current = 0;
      const progress = Math.min(1, (now - started) / 1050);
      if (flightRef.current !== flightId) return;
      const t = progress ** 3 * (progress * (progress * 6 - 15) + 10);
      setCamera(
        {
          x: start.x + (target.x - start.x) * t,
          y: start.y + (target.y - start.y) * t,
          zoom: Math.exp(
            Math.log(start.zoom) + Math.log(target.zoom / start.zoom) * t,
          ),
        },
        scope,
      );
      if (flightRef.current !== flightId) return;
      if (progress < 1) animationRef.current = requestAnimationFrame(step);
      else {
        flightRef.current = 0;
        if (fit) setCamera(null, scope);
      }
    };
    setCamera(start, scope);
    if (flightRef.current !== flightId) return;
    animationRef.current = requestAnimationFrame(step);
  };
  const chooseZone = (id: string | null) => {
    if (id === selectedTopic) {
      const zone = model.zones.find((item) => item.id === id);
      flyTo(
        fitCamera(zone?.bounds ?? model.bounds, model.bounds, size),
        id,
        true,
      );
    } else {
      cancelFlight();
      if (selectedTopic !== null) setCamera(null, id);
    }
    onSelectTopic(id);
  };
  const zoom = (levels: number, anchor = { x: 0.5, y: 0.5 }) => {
    const before = getCamera();
    const next = zoomCamera(before, levels, anchor, model.bounds, size);
    setCamera(next);
  };
  const handlePan = (dx: number, dy: number) => {
    setCamera(panCamera(getCamera(), dx, dy, model.bounds, size));
  };
  const handleInteractionStart = () => {
    cancelFlight();
    clearTopicMapHover(store);
  };
  const gestures = usePanZoomGestures({
    target: stageRef,
    onPan: handlePan,
    onZoom: zoom,
    onInteractionStart: handleInteractionStart,
  });
  // Browser fullscreen and OS motion preferences are external subscriptions.
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => {
      if (motion.matches) setTopicMapHover(store, null, null, { x: 0, y: 0 });
      store.setState({
        reducedMotion: motion.matches,
      });
    };
    // Leaving browser fullscreen (Escape, system gesture) also leaves the overlay.
    const updateFullscreen = () => {
      if (document.fullscreenElement) return;
      clearTopicMapHover(store);
      store.setState({ isFullscreen: false });
    };
    updateMotion();
    motion.addEventListener("change", updateMotion);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => {
      motion.removeEventListener("change", updateMotion);
      document.removeEventListener("fullscreenchange", updateFullscreen);
      flightRef.current = 0;
      cancelAnimationFrame(animationRef.current);
    };
  }, [store]);
  // The fixed overlay alone covers the viewport; iPhone Safari has no element
  // fullscreen, so the browser API only additionally hides browser chrome.
  const toggleFullscreen = () => {
    cancelFlight();
    clearTopicMapHover(store);
    if (store.getState().isFullscreen) {
      exitFullscreen();
      return;
    }
    // The remounted section must exist while the tap still counts as a gesture.
    flushSync(() => store.setState({ isFullscreen: true }));
    if (document.fullscreenEnabled)
      sectionRef.current?.requestFullscreen().catch(() => undefined);
  };
  const exitFullscreen = () => {
    // The section stays mounted until the browser lets go of it; its
    // fullscreenchange then clears the overlay.
    if (document.fullscreenElement === sectionRef.current) {
      document
        .exitFullscreen()
        .catch(() => store.setState({ isFullscreen: false }));
      return;
    }
    store.setState({ isFullscreen: false });
  };
  const selectTrace = (id: string | null) => {
    if (id !== null && matchingTraceIds && !matchingTraceIds.has(id)) return;
    if (previewOnSelect) {
      const state = store.getState();
      if (
        id !== null &&
        getTopicMapHover(state, state.frame).hoveredId !== id
      ) {
        cancelFlight();
        if (state.frame) {
          setCamera(state.frame.camera);
          store.setState({ isMoving: false });
        }
        setTopicMapHover(store, id, null);
        return;
      }
    }
    clearTopicMapHover(store);
    if (previewOnSelect && id === null) return;
    // Opening a trace hands over to the page's trace surface.
    if (id !== null && store.getState().isFullscreen) exitFullscreen();
    onSelectTrace(id);
  };
  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    gestures.pointerHandlers.onPointerMove(event);
    if (previewOnSelect || event.pointerType !== "mouse") return;
    const pointerAt = { x: event.clientX, y: event.clientY };
    if (event.buttons !== 0) {
      clearTopicMapHover(store);
      store.setState({ pointerAt });
      return;
    }
    const previous = store.getState().pointerAt;
    if (
      previous &&
      Math.hypot(pointerAt.x - previous.x, pointerAt.y - previous.y) <= 0.5
    )
      return;
    if (gestures.isDragging) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const at = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
    const pointer = store.getState().reducedMotion
      ? { x: 0, y: 0 }
      : {
          x: (at.x / size.width - 0.5) * 2,
          y: (at.y / size.height - 0.5) * 2,
        };
    const frame = store.getState().frame;
    const intended = getCamera();
    if (
      store.getState().isMoving ||
      !frame ||
      frame.model !== model ||
      frame.readingTopic !== selectedTopic ||
      frame.matchingTraceIds !== matchingTraceIds ||
      frame.size.width !== size.width ||
      frame.size.height !== size.height ||
      frame.camera.zoom !== intended.zoom ||
      frame.camera.x !== intended.x ||
      frame.camera.y !== intended.y
    ) {
      setTopicMapHover(store, null, null, pointer, pointerAt);
      return;
    }
    const hovered = hitMapNode(frame, at);
    setTopicMapHover(store, hovered?.traceId ?? null, null, pointer, pointerAt);
  };
  const handleStageClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const frame = store.getState().frame;
    const point =
      frame &&
      frame.model === model &&
      frame.readingTopic === selectedTopic &&
      frame.matchingTraceIds === matchingTraceIds
        ? hitMapNode(frame, {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          })
        : null;
    selectTrace(point?.traceId ?? null);
  };
  const handleStageDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (previewOnSelect || event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    cancelFlight();
    zoom(1, {
      x: (event.clientX - rect.left) / size.width,
      y: (event.clientY - rect.top) / size.height,
    });
  };
  const handlePointerLeave = () => {
    if (previewOnSelect) return;
    setTopicMapHover(store, null, null, { x: 0, y: 0 });
  };
  const handleStageKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !mapKeys.has(event.key)) return;
    event.preventDefault();
    cancelFlight();
    const zoomLevels = zoomKeyLevels[event.key];
    if (zoomLevels !== undefined) {
      zoom(zoomLevels);
      return;
    }
    const pan = arrowKeyPan[event.key];
    if (pan) {
      handlePan(pan.dx, pan.dy);
      return;
    }
    if (event.key === "Escape") {
      handleEscape();
      return;
    }
    chooseZone(null);
  };
  const handleEscape = () => {
    if (store.getState().isFullscreen) {
      toggleFullscreen();
      return;
    }
    if (selectedTraceId) {
      clearTopicMapHover(store);
      onSelectTrace(null);
      return;
    }
    chooseZone(null);
  };
  const handleControlPointerEnter = () => clearTopicMapHover(store);
  const handleFitMap = () => chooseZone(null);
  const handleZoomOut = () => {
    cancelFlight();
    zoom(-0.5);
  };
  const handleZoomIn = () => {
    cancelFlight();
    zoom(0.5);
  };
  const handleToggleFullscreen = () => {
    toggleFullscreen();
  };
  return (
    <section
      ref={sectionRef}
      aria-label="Scatter"
      className={cn(
        "ph-no-capture bg-background flex min-w-0 flex-col overflow-hidden",
        // Filling a panel, the panel draws the edges; a standalone map keeps its card.
        !fillContainer && !fullscreen && "rounded-lg border",
        fillContainer && "h-full min-h-0",
        fullscreen &&
          "fixed inset-0 h-auto overscroll-none pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]",
      )}
    >
      <div
        ref={stageRef}
        tabIndex={0}
        role="group"
        aria-label="Interactive scatter. Drag or scroll to pan, pinch or control scroll to zoom. Arrow keys pan, plus and minus zoom, zero fits the scatter."
        className={cn(
          "bg-muted/10 focus-visible:ring-ring relative w-full overflow-hidden overscroll-contain outline-none select-none focus-visible:ring-2 focus-visible:ring-inset",
          fullscreen || fillContainer
            ? "min-h-0 flex-1"
            : "h-[clamp(380px,64vh,820px)] min-h-[340px]",
          gestures.isDragging ? "cursor-grabbing" : "cursor-grab",
        )}
        style={{ touchAction: "none" }}
        {...gestures.pointerHandlers}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onClick={handleStageClick}
        onDoubleClick={handleStageDoubleClick}
        onKeyDown={handleStageKeyDown}
      >
        <div
          role="toolbar"
          aria-label="Scatter controls"
          className="bg-background/85 absolute top-2 right-2 z-20 flex items-center gap-0.5 rounded-md border p-0.5 shadow-sm backdrop-blur-sm"
          onPointerDown={stopPointerPropagation}
          onPointerMove={stopPointerPropagation}
          onPointerEnter={handleControlPointerEnter}
        >
          <IconButton
            icon={LocateFixed}
            label="Fit scatter (0)"
            onClick={handleFitMap}
          />
          <IconButton
            icon={Minus}
            label="Zoom out (-)"
            onClick={handleZoomOut}
          />
          <ZoomReadout
            store={store}
            initialCamera={initialCamera}
            scope={selectedTopic}
          />
          <IconButton icon={Plus} label="Zoom in (+)" onClick={handleZoomIn} />
          <IconButton
            icon={fullscreen ? X : Maximize2}
            label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            onClick={handleToggleFullscreen}
          />
        </div>
        <div
          aria-hidden
          className={cn(
            styles.grain,
            "bg-foreground-tertiary pointer-events-none absolute inset-0 opacity-12 dark:opacity-6",
          )}
        />
        <TopicMapCanvas
          model={model}
          size={size}
          camera={initialCamera}
          store={store}
          selectedTopic={selectedTopic}
          selectedTraceId={selectedTraceId}
          matchingTraceIds={matchingTraceIds}
        />
        <MapBackgroundLabels
          store={store}
          pickedTopic={pickedTopic}
          matchCounts={matchCounts}
        />
        <MapLabels
          model={model}
          size={size}
          store={store}
          selectedTopic={selectedTopic}
          selectedTraceId={selectedTraceId}
          matchingTraceIds={matchingTraceIds}
          previewOnSelect={previewOnSelect}
          pinSelection={pinSelection}
        />
        {model.points.length === 0 && (
          <div className="text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm">
            No plotted summaries in this selection. Try a wider time range.
          </div>
        )}
        <div className="text-muted-foreground pointer-events-none absolute right-4 bottom-3 left-4 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <LayoutReadout
            store={store}
            population={
              matchingTraceIds
                ? `${model.points.filter((point) => matchingTraceIds.has(point.traceId)).length.toLocaleString()} of ${model.populationLabel} match`
                : model.populationLabel
            }
            missingSummaryCount={data.missingSummaryCount}
            unpositionedCount={data.unpositionedCount}
          />
          {!fillContainer && (
            <span>
              Drag / scroll to pan · Pinch / Ctrl or ⌘ + scroll to zoom
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

function ZoomReadout({
  store,
  initialCamera,
  scope,
}: {
  store: TopicMapStore;
  initialCamera: Camera;
  scope: string | null;
}) {
  const camera = useStore(store, (s) => s.camera);
  const cameraScope = useStore(store, (s) => s.scope);
  return (
    <span
      className="text-muted-foreground w-12 text-center text-xs tabular-nums"
      aria-label="Zoom level"
    >
      {Math.round(
        (cameraScope === scope && camera ? camera.zoom : initialCamera.zoom) *
          100,
      )}
      %
    </span>
  );
}

function LayoutReadout({
  store,
  population,
  missingSummaryCount,
  unpositionedCount,
}: LayoutReadoutProps) {
  const handlePointerEnter = () => clearTopicMapHover(store);
  return (
    <Tooltip
      label={mapCoverageLabel(
        population,
        missingSummaryCount,
        unpositionedCount,
      )}
      hoverableContent={false}
    >
      {({ getTriggerProps }) => (
        <button
          {...getTriggerProps()}
          type="button"
          aria-label={`Map coverage: ${population}`}
          className="focus-visible:outline-ring pointer-events-auto cursor-help text-left focus-visible:outline-2"
          onPointerDown={stopPointerPropagation}
          onPointerMove={stopPointerPropagation}
          onPointerEnter={handlePointerEnter}
        >
          {population}
        </button>
      )}
    </Tooltip>
  );
}

function MapLabels({
  model,
  size,
  store,
  selectedTopic,
  selectedTraceId,
  matchingTraceIds,
  previewOnSelect,
  pinSelection,
}: MapLabelsProps) {
  const state = useStore(store);
  const frame = state.frame;
  const hover = getTopicMapHover(state, frame);
  // A pinned selection shows its card whenever nothing else is hovered.
  const pinnedId =
    pinSelection && !hover.hoveredId && !hover.hoveredZoneId
      ? selectedTraceId
      : null;
  const hoveredTraceId = hover.hoveredId ?? pinnedId;
  const labels =
    pinnedId &&
    !state.hoverLabels.some(
      (label) => label.kind === "trace" && label.id === pinnedId,
    )
      ? [
          ...state.hoverLabels,
          {
            kind: "trace" as const,
            id: pinnedId,
            token: -1,
            active: true,
            frame,
          },
        ]
      : state.hoverLabels;
  const current =
    frame !== null &&
    frame.model === model &&
    frame.size.width === size.width &&
    frame.size.height === size.height &&
    frame.readingTopic === selectedTopic &&
    frame.matchingTraceIds === matchingTraceIds;
  const handleHoverTransitionEnd = (
    event: ReactTransitionEvent<HTMLDivElement>,
  ) => {
    if (
      event.currentTarget.dataset.active === "false" &&
      event.propertyName === "opacity"
    )
      finishTopicMapHover(
        store,
        Number(event.currentTarget.dataset.hoverToken),
      );
  };
  return (
    <div className="pointer-events-none absolute inset-0">
      {labels.map((label) => {
        if (!frame || frame.model !== model) return null;
        const active =
          current &&
          label.active &&
          (label.kind === "trace"
            ? hoveredTraceId === label.id
            : hover.hoveredZoneId === label.id) &&
          (previewOnSelect ||
            label.kind !== "trace" ||
            frame.nodeById.has(label.id));
        const source = active ? frame : label.frame;
        if (!source) return null;
        const hints = prepareMapHover(
          source,
          label.kind === "trace" ? label.id : null,
          label.kind === "zone" ? label.id : null,
        );
        const trace = hints.traces[0];
        const zone = hints.zones[0];
        if (!trace && !zone) return null;
        const rect = trace?.card ?? zone!.label;
        const topicPrefix = trace?.topicName ? `${trace.topicName}. ` : "";
        return (
          <div
            key={label.token}
            role="tooltip"
            data-testid="topic-map-hover-card"
            data-topic-trace={trace?.point.traceId}
            data-topic-zone={zone?.id}
            data-trace-id={trace?.point.traceId}
            data-active={active}
            data-hover-token={label.token}
            data-hovered={active && label.kind === "trace"}
            aria-hidden={!active}
            aria-label={
              trace
                ? `Trace summary: ${topicPrefix}${trace.point.summary}`
                : `${zone!.name}, ${zone!.countLabel}`
            }
            onTransitionEnd={handleHoverTransitionEnd}
            className={cn(
              "bg-background text-foreground pointer-events-none absolute flex flex-col overflow-hidden rounded-lg border text-left shadow-md",
              styles.hoverCard,
              active ? styles.enter : styles.exit,
            )}
            style={{
              left: rect.x,
              top: rect.anchorY,
              width: rect.width,
              maxHeight: rect.height,
              // Percentages use the rendered height; clamp keeps the card inside its reserved bounds.
              translate: `0 clamp(${rect.y - rect.anchorY}px, ${-100 * rect.anchorFraction}%, calc(${rect.y + rect.height - rect.anchorY}px - 100%))`,
            }}
          >
            {(trace ? trace.topicName : zone!.name) && (
              <HoverCardHeader
                color={trace?.point.color ?? zone!.color}
                title={(trace ? trace.topicName : zone!.name)!}
              />
            )}
            <div className="min-h-0 px-3 py-2.5 text-sm leading-relaxed">
              {trace ? (
                <>
                  <span className="line-clamp-6">{trace.excerpt}</span>
                  {previewOnSelect && (
                    <span className="text-muted-foreground mt-2 block text-xs">
                      Tap again to view trace
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span className="text-muted-foreground mb-1 block font-mono text-xs">
                    {zone!.countLabel} · {zone!.shareLabel}
                  </span>
                  <span className="line-clamp-3">{zone!.detail}</span>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MapBackgroundLabels({
  store,
  pickedTopic,
  matchCounts,
}: {
  store: TopicMapStore;
  pickedTopic: string | null;
  matchCounts?: ReadonlyMap<string, number>;
}) {
  const frame = useStore(store, (state) => state.frame);
  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-hidden
    >
      {frame &&
        prepareMapTextLabels(frame, pickedTopic, matchCounts).map((label) => (
          <div
            key={label.id}
            data-topic-background-label={label.id}
            data-label-kind={label.kind}
            className={cn(
              "text-muted-foreground pointer-events-none absolute overflow-hidden text-center",
              styles.backgroundLabel,
            )}
            style={{
              left: label.rect.x,
              top: label.rect.y,
              width: label.rect.width,
              height: label.rect.height,
              opacity: label.opacity,
            }}
          >
            <div
              className={styles.labelEmphasis}
              style={{ opacity: label.emphasis }}
            >
              <span
                className={cn(
                  "line-clamp-2 block leading-[1.2]",
                  label.kind === "zone" && "font-bold",
                  label.selected || label.matchCount
                    ? styles.labelTitleSelected
                    : styles.labelTitle,
                )}
                style={
                  {
                    fontSize: label.fontSize,
                    "--label-color": label.color,
                  } as CSSProperties
                }
              >
                {label.title}
              </span>
              {label.matchCount ? (
                <span className="text-foreground mt-0.5 block font-mono text-[11px] leading-4">
                  {label.matchCount.toLocaleString()} match
                </span>
              ) : null}
              {label.description.length > 0 && (
                <span
                  className="mt-1 line-clamp-2 block text-[11px] leading-relaxed"
                  style={{ opacity: label.detailOpacity }}
                >
                  {label.description}
                </span>
              )}
            </div>
          </div>
        ))}
    </div>
  );
}

function HoverCardHeader({ color, title }: { color: string; title: string }) {
  return (
    <span className="bg-muted/50 flex shrink-0 items-center gap-2 border-b px-3 py-2 text-xs">
      <span
        aria-hidden
        className="size-2.5 shrink-0 rounded-xs"
        style={{ backgroundColor: color }}
      />
      <span className="text-muted-foreground truncate" title={title}>
        {title}
      </span>
    </span>
  );
}

function stopPointerPropagation(event: ReactPointerEvent<HTMLElement>) {
  event.stopPropagation();
}

function mapCoverageLabel(
  population: string,
  missingSummaryCount: number,
  unpositionedCount: number,
) {
  return `${population}.\n${missingSummaryCount.toLocaleString()} saved map points have no current summary.\n${unpositionedCount.toLocaleString()} current summaries have no saved coordinates.`;
}

export type TopicMapExplorerProps = {
  data: MapData;
  topics: MapTopic[];
  /** A topic chosen outside the map; its name is emphasized without moving the camera. */
  pickedTopic?: string | null;
  selectedTopic: string | null;
  onSelectTopic: (id: string | null) => void;
  onSelectTrace: (traceId: string | null) => void;
  selectedTraceId: string | null;
  matchingTraceIds?: ReadonlySet<string>;
  /** Per topic, the traces meeting the page's filters apart from a picked topic; names them with a count. */
  matchCounts?: ReadonlyMap<string, number>;
  fillContainer?: boolean;
  previewOnSelect?: boolean;
  /** Keeps the selected trace's summary card open, e.g. while its peek shows. */
  pinSelection?: boolean;
};

type LayoutReadoutProps = {
  store: TopicMapStore;
  population: string;
  missingSummaryCount: number;
  unpositionedCount: number;
};

type MapLabelsProps = {
  model: TopicMapModel;
  size: Size;
  store: TopicMapStore;
  selectedTopic: string | null;
  selectedTraceId: string | null;
  matchingTraceIds?: ReadonlySet<string>;
  previewOnSelect: boolean;
  pinSelection: boolean;
};
