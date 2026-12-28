import { defineStore } from "pinia";
import type { Color, SetListsWrapper, SheetFile } from "../models/types";
import { client } from "../trcpClient";
import { useNotices } from "./notices";
import {
  setListsChangedText,
  setListsNewerVersionText,
  setListsSaveFailedText,
  setListsUnreadableText,
} from "./setListTexts";

const noSetLists = (): SetListsWrapper => ({ version: 2, setLists: [] });

/** Widths of the pencil (free hand drawing) in canvas px; the first, thinnest one is the default. */
export const PEN_SIZES = [1, 6, 18] as const;

/**
 * The set lists as last loaded from or saved to `setListsFolder` (JSON), so that only real changes are
 * saved; `null` when none are loaded.
 */
let setListsSnapshot: string | null = null;

/**
 * The set lists the file in `setListsFolder` held at the last load or save (JSON; `"null"`: none), sent as
 * the base of a save, so a save never overwrites set lists another PC wrote in the meantime.
 */
let setListsBase = "null";

/** Loads and saves of the set lists run one after another, so a load never overtakes an earlier save. */
let setListsQueue: Promise<unknown> = Promise.resolve();
function queuedSetListsTask(task: () => Promise<void>): Promise<void> {
  const next = setListsQueue.then(task);
  setListsQueue = next.catch(() => undefined);
  return next;
}

type SaveSetListsResult = Awaited<ReturnType<typeof client.saveSetLists.mutate>>;

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

let sheetMusicFolder = localStorage.getItem("sheetMusicFolder");
sheetMusicFolder = sheetMusicFolder || "";

const useStore = defineStore("app", {
  state: () => ({
    sheetMusicFolder: sheetMusicFolder,
    searchTerm: "",
    /**
     * The pen of the title bar (spec 2026-12-28-always-on-editing, „Stift“): on, pencil or marker, colour and the
     * pencil's width (`PEN_SIZES`). The settings stay for the app's run; the mounted SheetViewer switches it off when the
     * sheet is left.
     */
    pen: { active: false, marker: false, color: { r: 0, g: 0, b: 0 } as Color, size: 1 as 1 | 6 | 18 },
    /** The title bar's ♪ or T was pressed: the mounted SheetViewer opens the symbol or text dialog and clears it. */
    insertRequest: null as "icon" | "text" | null,
    /** Set by the mounted SheetViewer: a chosen symbol or text waits for the tap that places it („Tippe auf die Stelle“). */
    placing: false,
    /** Counts the presses of the title bar's ✕ while placing; the mounted SheetViewer drops the symbol or text on each. */
    cancelPlacingRequests: 0,
    /**
     * Why the open sheet's marks cannot be changed: its markup could not be loaded (editing would overwrite it) or
     * cannot be saved into its PDF (the notice text). null: they can. Set by the mounted SheetViewer only.
     */
    markupBlockReason: null as string | null,
    /** The overview of the open sheet's play order (spec 2026-12-27), where its roll is edited. */
    playOrderMode: false,
    /** Set by the mounted SheetViewer: the overview can be opened. */
    playOrderModeAvailable: false,
    /**
     * Set by the mounted SheetViewer while the sheet loads: pages rendered of all pages, and whether the check
     * whether markup can be saved into the PDF still runs. null: nothing loading (or not in the viewer).
     */
    sheetLoading: null as { loaded: number; total: number; checking: boolean } | null,
    /**
     * Set by the mounted SheetViewer until its sheet settings (play order, dividers) arrived, also unreadable
     * ones: the pencil waits for them, so the order cannot change under an edit.
     */
    sheetSettingsLoading: false,
    /** Set by the mounted SheetViewer while its sheet is zoomed: the app bar shows „ganze Seite“. */
    zoomed: false,
    /** Counts the presses of the app bar's „ganze Seite“; the mounted SheetViewer shows the whole page on each. */
    zoomResetRequests: 0,
    setListsWrapper: noSetLists(),
    /**
     * The folder the set lists in `setListsWrapper` were loaded from ("" = none loaded). Set lists are saved
     * only into this folder and only while it is the current sheet folder.
     */
    setListsFolder: "",
    /** The notice when the current folder's set lists could not be loaded; nothing is saved meanwhile. */
    setListsError: null as string | null,
    setListEditMode: false,
    filesAndFolder: new Array<SheetFile>(),
    searchResults: new Array<SheetFile>(),
    sortSetListEnabled: false,
    setListDeletionMode: false,
    showEditSetListDialog: false,
  }),
  getters: {},
  actions: {
    /**
     * A sheet folder was chosen: remember it and load its set lists. Empty (selection cancelled): nothing.
     * The set lists of the previous folder are dropped, never saved into the new one.
     */
    setSheetMusicFolder(folder: string) {
      if (!folder) return;
      this.sheetMusicFolder = folder;
      localStorage.setItem("sheetMusicFolder", folder);
      setListsSnapshot = null;
      setListsBase = "null";
      this.setListsFolder = "";
      this.setListsError = null;
      this.setListsWrapper = noSetLists();
      void this.loadSetLists();
    },
    togglePlayOrderMode: function () {
      this.playOrderMode = !this.playOrderMode;
    },
    requestZoomReset: function () {
      this.zoomResetRequests++;
    },
    toggleSetListDeletionMode: function () {
      this.setListDeletionMode = !this.setListDeletionMode;
    },
    toggleSetListSortMode: function () {
      this.sortSetListEnabled = !this.sortSetListEnabled;
    },
    async loadFiles(basePath: string, relativePath: string) {
      const filesAndFolder = await client.loadFilesForFolder.query({
        basePath,
        relativePath,
      });
      this.filesAndFolder = filesAndFolder;
    },
    /**
     * Loads the current folder's set lists from its `.config.json`. An unreadable file empties the set lists
     * in memory, shows the notice and blocks saving until a load succeeds. A result for a folder that is no
     * longer the current one is dropped.
     */
    async loadSetLists() {
      if (!this.sheetMusicFolder) return;
      await queuedSetListsTask(() => this.loadSetListsNow());
    },
    /** The body of `loadSetLists`, for use inside a queued set list task. */
    async loadSetListsNow() {
      const folder = this.sheetMusicFolder;
      if (!folder) return;
      let result;
      try {
        result = await client.loadSetLists.query(folder);
      } catch (error) {
        console.error("Error loading set lists:", error);
        return;
      }
      if (this.sheetMusicFolder !== folder) return;
      if (result.kind === "ok") {
        const setLists = result.setLists ?? noSetLists();
        setListsSnapshot = JSON.stringify(setLists);
        setListsBase = JSON.stringify(result.setLists);
        this.setListsFolder = folder;
        this.setListsError = null;
        this.setListsWrapper = setLists;
      } else {
        setListsSnapshot = null;
        setListsBase = "null";
        this.setListsFolder = "";
        this.setListsError = result.newerVersion
          ? setListsNewerVersionText
          : setListsUnreadableText(result.file, result.message);
        this.setListsWrapper = noSetLists();
        useNotices().show(this.setListsError);
      }
    },
    /**
     * Saves the set lists into the folder they were loaded from, only if that is the current folder, the
     * load succeeded and they differ from what was last loaded or saved. A failure shows a notice. If the
     * file holds other set lists than the last load or save (another PC changed them), nothing is written:
     * the set lists are loaded again and a notice asks to repeat the last change.
     */
    async saveSetLists() {
      await queuedSetListsTask(async () => {
        const folder = this.sheetMusicFolder;
        if (!folder || this.setListsFolder !== folder || this.setListsError !== null) return;
        const text = JSON.stringify(this.setListsWrapper);
        if (text === setListsSnapshot) return;
        let result: SaveSetListsResult;
        try {
          result = await client.saveSetLists.mutate({
            basePath: folder,
            setListsWrapper: JSON.parse(text),
            base: JSON.parse(setListsBase),
          });
        } catch (error) {
          console.error("Error saving set lists:", error);
          result = { ok: false, reason: "failed", message: errorMessage(error) };
        }
        if (!result.ok) {
          if (result.reason === "changed") {
            useNotices().show(setListsChangedText);
            await this.loadSetListsNow();
          } else {
            useNotices().show(setListsSaveFailedText(result.message));
          }
          return;
        }
        if (this.setListsFolder === folder) {
          setListsSnapshot = text;
          setListsBase = text;
        }
      });
    },
    async searchForFiles(searchTerm: string) {
      const searchResults = await client.search.query({
        basePath: this.sheetMusicFolder,
        searchTerm: searchTerm,
      });
      this.searchResults = searchResults;
    },
  },
});

export default useStore;
