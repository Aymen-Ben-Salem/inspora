// Undo and redo for a design. A drag (a slider, the framing, a text block, a mask stroke) is one step: its changes
// come in `live`, and the step lands when the drag ends (`commit`), or when anything else changes first.

export const HISTORY_LIMIT = 100;

export type History<T> = {
  past: readonly T[];
  present: T;
  future: readonly T[];
  /** The design before the drag that is running, if one is. */
  base: T | null;
};

export type HistoryAction<T> =
  | { type: "set"; next: T; live?: boolean }
  /** A change worked out from the design as it is when it applies: quick drags never build on a stale design. */
  | { type: "update"; change: (present: T) => T; live?: boolean }
  | { type: "commit" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "replace"; next: T };

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [], base: null });

const remember = <T>(past: readonly T[], step: T) => [...past, step].slice(-HISTORY_LIMIT);

export function historyReducer<T>(state: History<T>, action: HistoryAction<T>): History<T> {
  switch (action.type) {
    case "set": {
      if (action.next === state.present) return state;
      if (action.live) return { ...state, present: action.next, future: [], base: state.base ?? state.present };
      // A drag still running lands as its own step first.
      const past = state.base !== null && state.base !== state.present ? remember(state.past, state.base) : state.past;
      return { past: remember(past, state.present), present: action.next, future: [], base: null };
    }
    case "update":
      return historyReducer(state, { type: "set", next: action.change(state.present), live: action.live });
    case "commit":
      if (state.base === null) return state;
      return state.base === state.present ? { ...state, base: null } : { ...state, past: remember(state.past, state.base), base: null };
    case "undo":
      // Undo during a drag drops the drag.
      if (state.base !== null) return { ...state, present: state.base, base: null };
      if (!state.past.length) return state;
      return { past: state.past.slice(0, -1), present: state.past[state.past.length - 1], future: [state.present, ...state.future], base: null };
    case "redo":
      if (state.base !== null || !state.future.length) return state;
      return { past: remember(state.past, state.present), present: state.future[0], future: state.future.slice(1), base: null };
    case "replace":
      // A design that isn't an edit (a reload's): no step.
      return startHistory(action.next);
  }
}

export const canUndo = (state: History<unknown>) => state.past.length > 0 || state.base !== null;
export const canRedo = (state: History<unknown>) => state.future.length > 0 && state.base === null;
