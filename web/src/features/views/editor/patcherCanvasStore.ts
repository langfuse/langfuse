import { createStore } from "zustand/vanilla";

export type PatcherPoint = { x: number; y: number };

type Gesture =
  | {
      kind: "module";
      id: string;
      start: PatcherPoint;
      origin: PatcherPoint;
      position: PatcherPoint;
      scale: number;
    }
  | {
      kind: "cable";
      sourceId: string;
      start: PatcherPoint;
      point: PatcherPoint;
    }
  | { kind: "pan"; start: PatcherPoint; origin: PatcherPoint };

type PatcherCanvasState = {
  gesture: Gesture | null;
  sourceId: string | null;
  selectedCable: string | null;
  notice: string | null;
  scale: number;
  actions: {
    beginMove: (id: string, start: PatcherPoint, origin: PatcherPoint) => void;
    beginCable: (
      sourceId: string,
      start: PatcherPoint,
      point: PatcherPoint,
    ) => void;
    beginPan: (start: PatcherPoint, origin: PatcherPoint) => void;
    move: (client: PatcherPoint, point: PatcherPoint) => void;
    finishGesture: () => void;
    chooseSource: (id: string) => void;
    selectCable: (id: string) => void;
    announce: (message: string) => void;
    cancel: () => void;
    zoom: (scale: number) => void;
  };
};

export function createPatcherCanvasStore() {
  return createStore<PatcherCanvasState>((set, get) => ({
    gesture: null,
    sourceId: null,
    selectedCable: null,
    notice: null,
    scale: 1,
    actions: {
      beginMove: (id, start, origin) =>
        set({
          gesture: {
            kind: "module",
            id,
            start,
            origin,
            position: origin,
            scale: get().scale,
          },
          sourceId: null,
          selectedCable: null,
          notice: null,
        }),
      beginCable: (sourceId, start, point) =>
        set({
          gesture: { kind: "cable", sourceId, start, point },
          sourceId,
          selectedCable: null,
          notice: null,
        }),
      beginPan: (start, origin) =>
        set({ gesture: { kind: "pan", start, origin } }),
      move: (client, point) => {
        const gesture = get().gesture;
        if (gesture?.kind === "cable") {
          set({ gesture: { ...gesture, point } });
        } else if (gesture?.kind === "module") {
          const snap = (value: number) =>
            Math.min(20000, Math.max(0, Math.round(value / 8) * 8));
          const position = {
            x: snap(
              gesture.origin.x + (client.x - gesture.start.x) / gesture.scale,
            ),
            y: snap(
              gesture.origin.y + (client.y - gesture.start.y) / gesture.scale,
            ),
          };
          if (
            position.x !== gesture.position.x ||
            position.y !== gesture.position.y
          )
            set({ gesture: { ...gesture, position } });
        }
      },
      finishGesture: () => set({ gesture: null }),
      chooseSource: (id) =>
        set({
          sourceId: get().sourceId === id ? null : id,
          selectedCable: null,
          notice: null,
        }),
      selectCable: (id) =>
        set({
          selectedCable: id,
          sourceId: null,
          notice:
            "Cable selected. Press Delete to disconnect, or use Disconnect.",
        }),
      announce: (notice) => set({ notice }),
      cancel: () =>
        set({
          gesture: null,
          sourceId: null,
          selectedCable: null,
          notice: null,
        }),
      zoom: (scale) =>
        set({ scale: Math.max(0.35, Math.min(1.5, scale)), gesture: null }),
    },
  }));
}

export type PatcherCanvasStore = ReturnType<typeof createPatcherCanvasStore>;
