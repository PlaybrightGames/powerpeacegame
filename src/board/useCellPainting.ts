/**
 * useCellPainting — everything the board needs for hand-painted cell labels, in one hook, so the
 * board itself only (1) runs its maps through `labelsFor`, (2) hands painting-mode clicks to
 * `paintAt`, and (3) draws `panel` and the overlay.
 *
 * Labels are read ONCE per board load (see `cellLabelStore`). Painting edits a local DRAFT per
 * planet with its own undo history; nothing is written until the host presses Save, and Save writes
 * that one planet. While painting, the board plays by the draft — what the host sees is what the
 * rules read.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PlanetMap } from '../lib/mapData';
import type { TerrainType } from '../lib/terrain';
import {
  changedCells,
  exportLabelFile,
  parseLabelFile,
  seedLabels,
  terrainFingerprint,
  type LabelSet,
} from '../lib/cellLabels';
import {
  brushCells,
  fillRegion,
  paintCells,
  record,
  redo,
  resetLayer,
  startDraft,
  startHistory,
  undo,
  type Brush,
  type History,
  type PaintLayer,
} from '../lib/cellPaint';
import { candidateMapKeys, labelSetFor, mapKeyForSlot } from './labelledMaps';
import { fetchCellLabels, saveCellLabels } from './cellLabelStore';
import type { CellPaintPanelProps, PaintStatus, PaintTool } from './CellPaintPanel';

export interface SlotInfo {
  slot: number;
  /** The `planets` row id for this slot, or null if the database has none. */
  planetId: string | null;
  name: string;
  /** The map as computed from the art/generator, BEFORE any labels. */
  computed: PlanetMap;
  /** Whether the slot is showing its baked art (vs. the procedural stand-in while it loads). */
  bakedLoaded: boolean;
}

export interface CellPainting {
  /** The labels the RULES should read for a slot right now (draft while painting, else saved). */
  labelsFor: (slot: number) => LabelSet | null;
  painting: boolean;
  start: () => void;
  stop: () => void;
  /** A click while painting. The first click on a planet selects it; later clicks paint. */
  paintAt: (slot: number, q: number, r: number) => void;
  /** Overlay for a slot while painting, or null. */
  overlayFor: (slot: number) => { labels: LabelSet; layer: PaintLayer } | null;
  panel: CellPaintPanelProps;
}

const draftKey = (planetId: string, mapKey: string) => `${planetId}|${mapKey}`;

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * @param signedIn Labels are only readable signed in (the read is granted to `authenticated`), so a
 *   signed-out visitor's board does not ask — it plays on the computed terrain.
 */
export function useCellPainting(
  slots: readonly SlotInfo[],
  isHost: boolean,
  signedIn: boolean,
): CellPainting {
  const [saved, setSaved] = useState<LabelSet[]>([]);
  const [drafts, setDrafts] = useState<Record<string, History<LabelSet>>>({});
  const [painting, setPainting] = useState(false);
  const [activeSlot, setActiveSlot] = useState<number | null>(null);
  const [layer, setLayer] = useState<PaintLayer>('terrain');
  const [terrain, setTerrain] = useState<TerrainType>('ocean');
  const [owner, setOwner] = useState<string | null>(null);
  const [tool, setTool] = useState<PaintTool>('brush');
  const [radius, setRadius] = useState(0);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<PaintStatus | null>(null);

  // Every key the board could show, so one read covers art that finishes loading later.
  const slotNumbers = slots.map((s) => s.slot).join(',');
  const mapKeys = useMemo(
    () => candidateMapKeys(slotNumbers ? slotNumbers.split(',').map(Number) : []),
    [slotNumbers],
  );

  /** Take in a read's result. Shared by the load on mount and the re-read after a save. */
  const applyRead = useCallback(
    (result: Awaited<ReturnType<typeof fetchCellLabels>>) => {
      if (result.error) {
        // Not fatal: the board plays on the computed terrain. Only the host is told.
        if (isHost) setStatus({ tone: 'error', message: `Could not read painted cells: ${result.error}` });
        return;
      }
      setSaved(result.sets);
      if (isHost && result.warnings.length > 0) {
        setStatus({ tone: 'notice', message: `${result.warnings.length} saved cells could not be read and were skipped.` });
      }
    },
    [isHost],
  );

  const reload = useCallback(async () => {
    if (signedIn) applyRead(await fetchCellLabels(mapKeys));
  }, [signedIn, mapKeys, applyRead]);

  // Read once per load. A response that arrives after the inputs changed (or the board unmounted)
  // is dropped rather than applied to the wrong state.
  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    void fetchCellLabels(mapKeys).then((result) => {
      if (current) applyRead(result);
    });
    return () => {
      current = false;
    };
  }, [signedIn, mapKeys, applyRead]);

  /** The slot's identity right now: which planet, on which map. */
  const where = useCallback(
    (slot: number) => {
      const info = slots.find((s) => s.slot === slot);
      if (!info || !info.planetId) return null;
      return { info, planetId: info.planetId, mapKey: mapKeyForSlot(slot, info.bakedLoaded) };
    },
    [slots],
  );

  const savedFor = useCallback(
    (slot: number) => {
      const w = where(slot);
      return w ? labelSetFor(saved, w.planetId, w.mapKey) : null;
    },
    [where, saved],
  );

  const draftFor = useCallback(
    (slot: number) => {
      const w = where(slot);
      return w ? drafts[draftKey(w.planetId, w.mapKey)] ?? null : null;
    },
    [where, drafts],
  );

  const labelsFor = useCallback(
    (slot: number) => (painting ? draftFor(slot)?.present : null) ?? savedFor(slot),
    [painting, draftFor, savedFor],
  );

  const setDraft = useCallback(
    (slot: number, update: (h: History<LabelSet>) => History<LabelSet>) => {
      const w = where(slot);
      if (!w) return;
      const key = draftKey(w.planetId, w.mapKey);
      setDrafts((all) => {
        const current =
          all[key] ?? startHistory(startDraft(w.info.computed, w.planetId, w.mapKey, labelSetFor(saved, w.planetId, w.mapKey)));
        const next = update(current);
        return next === all[key] ? all : { ...all, [key]: next };
      });
    },
    [where, saved],
  );

  const paintAt = useCallback(
    (slot: number, q: number, r: number) => {
      if (!isHost) return;
      if (!where(slot)) {
        setStatus({ tone: 'error', message: 'This planet has no database row, so it cannot be painted.' });
        return;
      }
      if (slot !== activeSlot) {
        // Selecting a planet never paints it: switching planets should not cost a stray cell.
        setActiveSlot(slot);
        setDraft(slot, (h) => h);
        setStatus(null);
        return;
      }
      const brush: Brush = layer === 'terrain' ? { layer, terrain } : { layer, owner };
      setDraft(slot, (h) => {
        const next =
          tool === 'fill' ? fillRegion(h.present, { q, r }, brush) : paintCells(h.present, brushCells({ q, r }, radius), brush);
        return record(h, next);
      });
    },
    [isHost, where, activeSlot, setDraft, layer, terrain, owner, tool, radius],
  );

  const active = activeSlot === null ? null : where(activeSlot);
  const activeDraft = activeSlot === null ? null : draftFor(activeSlot);
  const activeSaved = activeSlot === null ? null : savedFor(activeSlot);
  const baseline =
    active && (activeSaved ?? seedLabels(active.info.computed, active.planetId, active.mapKey));
  const changes = activeDraft && baseline ? changedCells(baseline, activeDraft.present) : 0;
  const artChanged = !!activeSaved && !!active && activeSaved.sourceFingerprint !== terrainFingerprint(active.info.computed);

  const onSave = useCallback(async () => {
    if (activeSlot === null || !active) return;
    const draft = draftFor(activeSlot)?.present;
    if (!draft) return;
    setSaving(true);
    const result = await saveCellLabels(draft);
    setSaving(false);
    if (!result.ok) {
      setStatus({ tone: 'error', message: result.error });
      return;
    }
    setStatus({ tone: 'success', message: `Saved ${result.count} cells on ${active.info.name}.` });
    await reload();
  }, [activeSlot, active, draftFor, reload]);

  const onExport = useCallback(() => {
    // Every planet the board shows: the draft where there is one, else what is saved.
    const sets = slots
      .map((s) => draftFor(s.slot)?.present ?? savedFor(s.slot))
      .filter((s): s is LabelSet => s !== null);
    if (sets.length === 0) {
      setStatus({ tone: 'notice', message: 'Nothing painted yet, so there is nothing to export.' });
      return;
    }
    download(exportLabelFile(sets), `cell-labels-${new Date().toISOString().slice(0, 10)}.json`);
    setStatus({ tone: 'success', message: `Exported ${sets.length} ${sets.length === 1 ? 'planet' : 'planets'}.` });
  }, [slots, draftFor, savedFor]);

  const onImport = useCallback(
    (text: string) => {
      const parsed = parseLabelFile(text);
      if (!parsed.ok) {
        setStatus({ tone: 'error', message: parsed.error });
        return;
      }
      let applied = 0;
      for (const set of parsed.sets) {
        const target = slots.find((s) => {
          const w = where(s.slot);
          return w && w.planetId === set.planetId && w.mapKey === set.mapKey;
        });
        if (!target) continue;
        // Into the draft as one undoable step, laid over the current art. Not saved until Save.
        setDraft(target.slot, (h) => record(h, startDraft(target.computed, set.planetId, set.mapKey, set)));
        applied++;
      }
      const skipped = parsed.sets.length - applied;
      setStatus({
        tone: applied > 0 ? 'success' : 'error',
        message:
          applied > 0
            ? `Loaded ${applied} ${applied === 1 ? 'planet' : 'planets'} — check, then Save each.` +
              (skipped > 0 ? ` ${skipped} skipped (different art).` : '')
            : 'None of the planets in that file match the art on the board.',
      });
    },
    [slots, where, setDraft],
  );

  const onStartOver = useCallback(() => {
    if (activeSlot === null || !active) return;
    const fromArt = seedLabels(active.info.computed, active.planetId, active.mapKey);
    setDraft(activeSlot, (h) => record(h, resetLayer(h.present, fromArt, layer)));
  }, [activeSlot, active, setDraft, layer]);

  const stop = useCallback(() => {
    setPainting(false);
    setStatus(null);
  }, []);

  const panel: CellPaintPanelProps = {
    planetName: active ? active.info.name : null,
    changes,
    everSaved: !!activeSaved,
    artChanged,
    layer,
    onLayerChange: setLayer,
    terrain,
    onTerrainChange: setTerrain,
    owner,
    onOwnerChange: setOwner,
    tool,
    onToolChange: setTool,
    radius,
    onRadiusChange: setRadius,
    canUndo: !!activeDraft && activeDraft.past.length > 0,
    canRedo: !!activeDraft && activeDraft.future.length > 0,
    onUndo: () => activeSlot !== null && setDraft(activeSlot, undo),
    onRedo: () => activeSlot !== null && setDraft(activeSlot, redo),
    onSave: () => void onSave(),
    saving,
    onExport,
    onImport,
    onStartOver,
    status,
    onClose: stop,
  };

  return {
    labelsFor,
    painting: painting && isHost,
    start: () => isHost && setPainting(true),
    stop,
    paintAt,
    overlayFor: (slot) => {
      if (!painting || !isHost) return null;
      const labels = labelsFor(slot);
      return labels ? { labels, layer } : null;
    },
    panel,
  };
}
