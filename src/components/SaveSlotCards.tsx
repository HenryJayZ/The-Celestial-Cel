import React, { useState } from 'react';
import { CelestialForm } from '../game/types';
import {
  SaveSlotId,
  SaveSlotMeta,
  formatSavePlayTime,
  formatSaveTimestamp,
} from '../game/saveSlots';

/**
 * Shared save-slot presentation.
 *
 * `SaveSlotCard` is the title-screen chronicle card (form / CC / progress with
 * LOAD · NEW · DELETE), `SaveSlotRow` is the compact pause-menu variant. Both
 * are presentational: every action is delegated so the engine stays the only
 * writer.
 *
 * The slot the engine autosaves into wears a cyan AUTOSAVE badge — that is the
 * one guaranteed to contain the newest progress.
 */

export interface SaveSlotHandlers {
  onLoadSlot: (id: SaveSlotId) => void;
  onNewSlot: (id: SaveSlotId) => void;
  onDeleteSlot: (id: SaveSlotId) => void;
}

interface FormAccent {
  text: string;
  edge: string;
  badge: string;
}

const FORM_ACCENT: Record<CelestialForm, FormAccent> = {
  base: {
    text: 'text-[#ece6f6]',
    edge: 'border-[#c084fc]/35',
    badge: 'bg-[#21193a] text-[#d8c9f5]',
  },
  shadow: {
    text: 'text-[#c4b5fd]',
    edge: 'border-[#818cf8]/45',
    badge: 'bg-[#1d1b47] text-[#c7d2fe]',
  },
  dark: {
    text: 'text-[#ff8fa3]',
    edge: 'border-[#ff244c]/45',
    badge: 'bg-[#2a0b18] text-[#ffb3c1]',
  },
  celestial: {
    text: 'text-[#fbbf24]',
    edge: 'border-[#fbbf24]/60',
    badge: 'bg-[#2a1f06] text-[#fde68a]',
  },
};

const ACTION_BASE =
  'cel-btn cut-corner-sm font-mono-hud text-[10px] font-bold tracking-[0.12em] px-2.5 py-1 cursor-pointer transition-colors';

const BTN_LOAD = `${ACTION_BASE} bg-[#ff244c] hover:bg-[#ff3d61] text-white shadow-[0_0_16px_rgba(255,36,76,0.35)]`;
const BTN_NEW = `${ACTION_BASE} bg-[#38bdf8] hover:bg-[#7dd3fc] text-[#07060d] shadow-[0_0_16px_rgba(56,189,248,0.28)]`;
const BTN_GHOST = `${ACTION_BASE} bg-[#1c1530] hover:bg-[#332258] text-[#d8cff0] border border-white/12`;
const BTN_WIPE = `${ACTION_BASE} bg-[#2a0b18] hover:bg-[#dc2626] text-[#ffb3c1] hover:text-white border border-[#ff5c7c]/45`;

const AutosaveBadge: React.FC = () => (
  <span
    data-slot-badge="autosave"
    title="The engine autosaves into this chronicle"
    className="inline-flex items-center gap-1 cut-corner-sm bg-[#062631] border border-[#38bdf8]/60 px-1.5 py-[1px] font-mono-hud text-[8px] font-bold tracking-[0.16em] text-[#7dd3fc]"
  >
    <span className="w-1.5 h-1.5 rounded-full bg-[#22d3ee] animate-pulse" aria-hidden="true" />
    AUTOSAVE
  </span>
);

const SlotStatusPill: React.FC<{ meta: SaveSlotMeta }> = ({ meta }) => {
  if (meta.isActive) return <AutosaveBadge />;
  if (meta.exists) {
    return (
      <span className="font-mono-hud text-[8px] font-bold tracking-[0.16em] text-[#8b7fa8] uppercase">
        SAVED
      </span>
    );
  }
  return (
    <span className="font-mono-hud text-[8px] font-bold tracking-[0.16em] text-[#5d5473] uppercase">
      EMPTY
    </span>
  );
};

function slotStatsLine(meta: SaveSlotMeta): string {
  return `CH.${meta.villainArcChapter} · ${meta.missionsCompleted}/${meta.missionsTotal} CLEARED`;
}

function slotTimeLine(meta: SaveSlotMeta, now: number): string {
  const stamp = formatSaveTimestamp(meta.updatedAt, now);
  const play = formatSavePlayTime(meta.playTimeMs);
  return play ? `${stamp} · ${play}` : stamp;
}

export const SaveSlotCard: React.FC<{ meta: SaveSlotMeta } & SaveSlotHandlers> = ({
  meta,
  onLoadSlot,
  onNewSlot,
  onDeleteSlot,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const accent = FORM_ACCENT[meta.form];
  const now = Date.now();

  return (
    <div
      data-save-slot={meta.id}
      data-slot-exists={meta.exists ? 'true' : 'false'}
      data-slot-active={meta.isActive ? 'true' : 'false'}
      className={`relative cut-corner-sm border p-2.5 flex flex-col gap-1 min-h-[104px] bg-[#0d0a18]/94 ${
        meta.isActive
          ? 'border-[#38bdf8]/70 shadow-[0_0_22px_rgba(56,189,248,0.16)]'
          : meta.exists
            ? `${accent.edge} hover:border-[#c084fc]/70`
            : 'border-white/12 hover:border-white/25'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="font-mono-hud text-[9px] font-bold tracking-[0.2em] text-[#9d91b5] uppercase">
          SLOT 0{meta.id}
        </span>
        <SlotStatusPill meta={meta} />
      </div>

      {meta.exists ? (
        <>
          <div className={`font-display font-extrabold italic text-[15px] leading-none ${accent.text}`}>
            {meta.formLabel}
          </div>
          <div className="font-mono-hud text-[10px] font-bold tracking-[0.08em] text-[#e9d5ff]">
            {meta.chaosPoints.toLocaleString()} CC
            <span className="ml-1.5 text-[8.5px] font-normal tracking-[0.12em] text-[#8b7fa8] uppercase">
              {meta.difficulty === 'insane' ? 'INSANE' : 'NORMAL'}
            </span>
          </div>
          <div className="font-mono-hud text-[8.5px] tracking-[0.1em] text-[#a79bb8] uppercase">
            {slotStatsLine(meta)}
          </div>
          <div className="font-mono-hud text-[8px] tracking-[0.1em] text-[#6f6588] uppercase">
            {slotTimeLine(meta, now)}
          </div>

          {confirmDelete ? (
            <div
              data-slot-confirm-delete={meta.id}
              className="mt-auto pt-1 flex items-center gap-1 bg-black/45 border border-[#ff244c]/45 px-1.5 py-1"
            >
              <span className="font-mono-hud text-[8px] font-bold tracking-[0.12em] text-[#fda4af] uppercase mr-auto">
                WIPE?
              </span>
              <button
                type="button"
                data-ui-interactive="true"
                data-slot-action="confirm-delete"
                aria-label={`Confirm deleting save slot ${meta.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setConfirmDelete(false);
                  onDeleteSlot(meta.id);
                }}
                className={`${BTN_WIPE} !px-2 !py-[3px] !text-[9px]`}
              >
                WIPE
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                data-slot-action="cancel-delete"
                aria-label={`Keep save slot ${meta.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setConfirmDelete(false);
                }}
                className={`${BTN_GHOST} !px-2 !py-[3px] !text-[9px]`}
              >
                KEEP
              </button>
            </div>
          ) : (
            <div className="mt-auto pt-1 flex items-center gap-1">
              <button
                type="button"
                data-ui-interactive="true"
                data-slot-action="load"
                aria-label={`Load save slot ${meta.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onLoadSlot(meta.id);
                }}
                className={BTN_LOAD}
              >
                LOAD
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                data-slot-action="delete"
                aria-label={`Delete save slot ${meta.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setConfirmDelete(true);
                }}
                className={BTN_GHOST}
              >
                DELETE
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="font-mono-hud text-[10px] font-bold tracking-[0.16em] text-[#6f6588] uppercase">
            NO CHRONICLE
          </div>
          <div className="font-mono-hud text-[8px] tracking-[0.1em] text-[#4f4762] uppercase">
            EMPTY SIGNAL
          </div>
          <div className="mt-auto pt-1">
            <button
              type="button"
              data-ui-interactive="true"
              data-slot-action="new"
              aria-label={`Create a new game in save slot ${meta.id}`}
              onClick={(e) => {
                e.currentTarget.blur();
                onNewSlot(meta.id);
              }}
              className={BTN_NEW}
            >
              NEW GAME
            </button>
          </div>
        </>
      )}
    </div>
  );
};

/** Compact one-line slot row used inside the pause / settings modal. */
export const SaveSlotRow: React.FC<{ meta: SaveSlotMeta } & SaveSlotHandlers> = ({
  meta,
  onLoadSlot,
  onNewSlot,
  onDeleteSlot,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const accent = FORM_ACCENT[meta.form];
  const now = Date.now();

  return (
    <div
      data-save-slot-row={meta.id}
      data-slot-exists={meta.exists ? 'true' : 'false'}
      data-slot-active={meta.isActive ? 'true' : 'false'}
      className={`flex flex-wrap items-center gap-2 cut-corner-sm border px-3 py-2 bg-[#0d0a18]/90 ${
        meta.isActive ? 'border-[#38bdf8]/60' : 'border-white/10'
      }`}
    >
      <span className="font-mono-hud text-[10px] font-bold tracking-[0.18em] text-[#9d91b5] uppercase w-12 shrink-0">
        SLOT 0{meta.id}
      </span>

      <div className="min-w-0 flex-1">
        {meta.exists ? (
          <>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={`font-display font-extrabold italic text-sm leading-none ${accent.text}`}>
                {meta.formLabel}
              </span>
              <span className={`cut-corner-sm px-1.5 py-[1px] font-mono-hud text-[8px] font-bold tracking-[0.12em] ${accent.badge}`}>
                {meta.chaosPoints.toLocaleString()} CC
              </span>
              <SlotStatusPill meta={meta} />
            </div>
            <div className="font-mono-hud text-[8.5px] tracking-[0.1em] text-[#8b7fa8] uppercase mt-0.5">
              {slotStatsLine(meta)} · {slotTimeLine(meta, now)}
            </div>
          </>
        ) : (
          <div className="font-mono-hud text-[9px] tracking-[0.14em] text-[#5d5473] uppercase">
            NO CHRONICLE · EMPTY
          </div>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {meta.exists ? (
          confirmDelete ? (
            <div
              data-slot-confirm-delete={meta.id}
              className="flex items-center gap-1 bg-black/45 border border-[#ff244c]/45 px-1.5 py-1"
            >
              <span className="font-mono-hud text-[8px] font-bold tracking-[0.12em] text-[#fda4af] uppercase">
                WIPE?
              </span>
              <button
                type="button"
                data-ui-interactive="true"
                data-slot-action="confirm-delete"
                aria-label={`Confirm deleting save slot ${meta.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setConfirmDelete(false);
                  onDeleteSlot(meta.id);
                }}
                className={`${BTN_WIPE} !px-2 !py-[2px] !text-[9px]`}
              >
                WIPE
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                data-slot-action="cancel-delete"
                aria-label={`Keep save slot ${meta.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setConfirmDelete(false);
                }}
                className={`${BTN_GHOST} !px-2 !py-[2px] !text-[9px]`}
              >
                KEEP
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                data-ui-interactive="true"
                data-slot-action="load"
                aria-label={`Load save slot ${meta.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onLoadSlot(meta.id);
                }}
                className={BTN_LOAD}
              >
                LOAD
              </button>
              <button
                type="button"
                data-ui-interactive="true"
                data-slot-action="delete"
                aria-label={`Delete save slot ${meta.id}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setConfirmDelete(true);
                }}
                className={BTN_GHOST}
              >
                DELETE
              </button>
            </>
          )
        ) : (
          <button
            type="button"
            data-ui-interactive="true"
            data-slot-action="new"
            aria-label={`Create a new game in save slot ${meta.id}`}
            onClick={(e) => {
              e.currentTarget.blur();
              onNewSlot(meta.id);
            }}
            className={BTN_NEW}
          >
            NEW
          </button>
        )}
      </div>
    </div>
  );
};