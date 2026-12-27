<template>

  <v-app>
    <v-app-bar density="compact" app dark
      v-bind:color="store.editMode ? 'red' : store.playOrderMode ? 'teal' : 'primary'">
      <template v-slot:prepend>
        <v-btn v-if="showBackButton" icon @click="onNavBack">
          <v-icon>mdi-arrow-left</v-icon>
        </v-btn>
      </template>



      <v-app-bar-title>{{ getTitle() }}</v-app-bar-title>
      <template v-slot:append>

        <div v-if="router.currentRoute.value.name === RouteNames.SheetSelection" class="searchFieldWrapper">

          <v-text-field append-inner-icon="mdi-magnify" density="compact" ref="searchWrapper" v-model="store.searchTerm"
            hide-details="auto" label="" width="100%" variant="underlined"></v-text-field>
        </div>

        <!-- „ganze Seite“ while the sheet is zoomed (spec 2026-12-28-always-on-editing, „Zoom“). -->
        <v-btn v-if="router.currentRoute.value.name === RouteNames.SheetViewer && store.zoomed" dark icon
          data-testid="zoom-fit" @click="store.requestZoomReset()">
          <v-icon>mdi-fit-to-page-outline</v-icon>
        </v-btn>

        <!-- The overview of the play order (spec 2026-12-27); off while the sheet loads and while editing, closing it
          always works. -->
        <v-btn v-if="router.currentRoute.value.name === RouteNames.SheetViewer" dark icon data-testid="play-order-button"
          :disabled="(!store.playOrderModeAvailable && !store.playOrderMode) || store.editMode"
          @click="store.togglePlayOrderMode()">
          <v-icon>{{ store.playOrderMode ? "mdi-close" : "mdi-playlist-edit" }}</v-icon>
        </v-btn>

        <!-- Off while the sheet loads (all pages, the write check and the sheet settings); closing an open edit mode
          always works. -->
        <v-btn v-if="router.currentRoute.value.name === RouteNames.SheetViewer" dark icon @click="onSwitchEditMode"
          :disabled="((store.markupEditDisabled || store.sheetLoading !== null || store.sheetSettingsLoading) && !store.editMode) || store.playOrderMode">
          <v-icon>{{ store.editMode ? "mdi-close" : "mdi-pencil" }}</v-icon>
        </v-btn>

        <v-btn v-if="router.currentRoute.value.name === RouteNames.SetList" dark icon @click="toggleSetListSortMode">
          <v-icon>
            {{ store.sortSetListEnabled ? "mdi-close" : "mdi-hand-back-right" }}
          </v-icon>
        </v-btn>

        <v-btn v-if="router.currentRoute.value.name === RouteNames.SetList && !store.setListEditMode" dark icon
          @click="startSetListEditMode">
          <v-icon>mdi-pencil</v-icon>
        </v-btn>

        <v-btn v-if="router.currentRoute.value.name === RouteNames.SetListList" dark icon
          @click="toggleSetListDeletionMode">
          <v-icon>{{ store.setListDeletionMode ? "mdi-close" : "mdi-delete" }}</v-icon>
        </v-btn>

        <!-- Favorite (spec 2026-11-25); off until the sheet's mark is loaded and for a sheet outside the folder. -->
        <v-btn v-if="router.currentRoute.value.name === RouteNames.SheetViewer" dark icon data-testid="favorite-current"
          :disabled="favoriteCurrent === null || favoriteCurrent.state === 'outside'" @click="onToggleFavorite">
          <v-icon>{{ favoriteCurrent?.favorite ? "mdi-heart" : "mdi-heart-outline" }}</v-icon>
        </v-btn>

        <v-dialog class="setListDialog" v-if="router.currentRoute.value.name === RouteNames.SheetViewer"
          v-model="addToSetListDialog" max-width="320" persistent>
          <template v-slot:activator="{ props }">
            <v-btn dark icon v-bind="props">
              <v-icon>mdi-plus</v-icon>
            </v-btn>
          </template>
          <v-card>
            <v-card-title class="text-h5">Change containing set lists?</v-card-title>
            <v-list-item v-for="item in setListsWrapper.setLists" :key="item.id">
              <v-checkbox density="compact" :label="item.name" v-model="selectedSetLists[item.id]"></v-checkbox>
            </v-list-item>
            <v-card-actions>
              <v-spacer></v-spacer>
              <v-btn color="green darken-1" text @click="addToSetListDialog = false">
                Cancel
              </v-btn>
              <v-btn color="green darken-1" text @click="addCurrentSheetToSetlist">
                Add/Remove
              </v-btn>
            </v-card-actions>
          </v-card>
        </v-dialog>

        <v-dialog v-if="showSettingsButton" v-model="dialog" max-width="320" persistent>
          <template v-slot:activator="{ props }">
            <v-btn dark icon v-bind="props">
              <v-icon>mdi-cog</v-icon>
            </v-btn>
          </template>
          <v-card>
            <v-card-title class="text-h5">Choose new root folder?</v-card-title>
            <v-card-actions>
              <v-spacer></v-spacer>
              <v-btn color="green darken-1" text @click="dialog = false">
                Disagree
              </v-btn>
              <v-btn color="green darken-1" text @click="navToSettings">
                Agree
              </v-btn>
            </v-card-actions>
          </v-card>
        </v-dialog>
      </template>

      <!-- Loading the sheet: share of rendered pages; indeterminate while only the write check runs. -->
      <v-progress-linear v-if="store.sheetLoading && router.currentRoute.value.name === RouteNames.SheetViewer"
        data-testid="sheet-loading" absolute location="bottom" color="white" height="3"
        :model-value="store.sheetLoading.total > 0 ? (store.sheetLoading.loaded / store.sheetLoading.total) * 100 : 0"
        :indeterminate="store.sheetLoading.loaded === store.sheetLoading.total" />
    </v-app-bar>

    <v-main>
      <router-view />
    </v-main>

    <!-- App-wide, so messages (e.g. a failed markup save) outlive the view that raised them. -->
    <v-snackbar :model-value="notices.open" @update:model-value="(open: boolean) => { if (!open) notices.dismiss(); }"
      :timeout="10000" multi-line>
      {{ notices.text }}
      <template v-slot:actions>
        <v-btn variant="text" @click="notices.dismiss()">OK</v-btn>
      </template>
    </v-snackbar>

    <MigrationDialog />
  </v-app>
  <dialog>
    <v-dialog persistent v-model="showUpdateDialog" max-width="500">
      <v-card>
        <v-card-title class="text-h5">New version available</v-card-title>
        <v-card-text v-if="!updateDownloaded">
          <v-progress-circular color="primary" indeterminate></v-progress-circular> Downloading the update
        </v-card-text>
        <v-card-text v-if="updateDownloaded">
          <p>Version {{ updateData.releaseName }} is ready to be installed.</p>
          <p>Release notes:</p>
          <div v-html="marked.parse(updateData.releaseNotes || '')" @click="onReleaseNotesClick"></div>
        </v-card-text>
        <v-card-actions>
          <v-spacer></v-spacer>

          <v-btn color="primary" v-if="updateDownloaded" text @click="restartForUpdate">
            Restart for update
          </v-btn>
          <v-btn color="secondary" text @click="showUpdateDialog = false">
            Close
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </dialog>
</template>

<script setup lang="ts">
import _ from "lodash";
import { marked } from "marked";
import { storeToRefs } from "pinia";
import { computed, onMounted, ref, watch, watchEffect } from "vue";
import { START_LOCATION } from "vue-router";
import MigrationDialog from "./components/MigrationDialog.vue";
import { RouteNames } from "./Enums";
import { LEAVE_SHEET_FAILED_TEXT } from "./migration/texts";
import type { UpdateData } from "./models/types";
import router from "./router";
import useStore from "./store";
import { useBulkMigration } from "./store/bulkMigration";
import { useFavorites } from "./store/favorites";
import { useMarkupSaves } from "./store/markupSaves";
import { useNotices } from "./store/notices";
import { client } from "./trcpClient";


const dialog = ref(false);
const addToSetListDialog = ref(false);
const appVersion = ref("");



const store = useStore();
const notices = useNotices();
const markupSaves = useMarkupSaves();
// Closing the window with unsaved markup first saves it, or asks.
markupSaves.installCloseGuard();
const bulkMigration = useBulkMigration();

// The migration gate (spec 2026-11-20): no sheet opens before the gate passed for the current folder.
router.beforeEach((to, from) => {
  if (to.name !== RouteNames.SheetViewer || bulkMigration.isPassed(store.sheetMusicFolder)) return;
  // The initial navigation (e.g. a reload while a sheet was open) is never aborted, or the router would
  // never be ready: it goes to the sheet list instead. Every later one is refused and stays where it is.
  if (from === START_LOCATION) return { name: RouteNames.SheetSelection, params: { path: window.path.sep } };
  return false;
});

// For the e2e tests: "pending" until the gate passed for the current folder, "failed" while the failure list
// or the cancelled state shows.
const migrationGateState = computed(() => {
  if (bulkMigration.isPassed(store.sheetMusicFolder)) return "passed";
  const { phase } = bulkMigration.phase;
  return phase === "failed" || phase === "cancelled" ? "failed" : "pending";
});
watchEffect(() => {
  document.documentElement.dataset.migrationGate = migrationGateState.value;
});

/**
 * The folder the gate has to run for now, "" for none (final review F1): a sheet folder is set and has not
 * passed, no run is in flight, and the dialog shows neither the failure list, nor the cancelled state, nor
 * the summary (there the user decides how to go on). Derived from state rather than from events, so every
 * way into "not passed and nothing running" starts the gate: the start, a folder change, a reload, a run
 * for another folder that ended.
 */
const gateFolder = computed(() => {
  const folder = store.sheetMusicFolder;
  if (!folder || bulkMigration.isPassed(folder) || bulkMigration.running) return "";
  const { phase } = bulkMigration.phase;
  return phase === "failed" || phase === "cancelled" || phase === "done" ? "" : folder;
});

/** Leaving the sheet before the gate runs; `starting` keeps a second start out meanwhile. */
let starting = false;

/**
 * Runs the migration gate for `folder` (spec 2026-11-20), after leaving an open sheet. A sheet that cannot
 * be left ends in the failure list, never in a state without a window.
 */
async function startMigrationGate(folder: string) {
  if (starting || bulkMigration.isRunning()) return;
  starting = true;
  try {
    if (router.currentRoute.value.name === RouteNames.SheetViewer) {
      await router.push({ name: RouteNames.SheetSelection, params: { path: window.path.sep } });
      if (router.currentRoute.value.name === RouteNames.SheetViewer) {
        console.warn("Could not leave the sheet before the markup migration");
        bulkMigration.fail(folder, LEAVE_SHEET_FAILED_TEXT);
        return;
      }
    }
  } catch (e) {
    console.warn("Could not leave the sheet before the markup migration", e);
    bulkMigration.fail(folder, e instanceof Error ? e.message : String(e));
    return;
  } finally {
    starting = false;
  }
  await bulkMigration.run(folder);
}

onMounted(() => {
  watch(gateFolder, (folder) => {
    if (folder) void startMigrationGate(folder);
  }, { immediate: true });
});


client.getVersion.query().then((version) => {
  appVersion.value = version;
})



const showBackButton = computed(() => {
  const currentRoute = router.currentRoute.value.name;
  switch (currentRoute) {
    case RouteNames.SheetSelection:
    case RouteNames.SheetViewer:
    case RouteNames.SetListList:
    case RouteNames.SetList:
      return true;
    case RouteNames.Overview:
    case RouteNames.FolderSetup:
      return false;
    default:
      console.log(`Unspecified route found ${String(currentRoute)}`);

      return true;
  }
})
const showSettingsButton = computed(() => {
  const currentRoute = router.currentRoute.value.name;
  return currentRoute === RouteNames.Overview;
})

function onNavBack() {
  const clearSearch = !!store.searchTerm;
  if (router.currentRoute.value.name === RouteNames.SheetSelection && clearSearch) {
    store.searchTerm = "";
    return;
  }
  if (store.editMode) {
    store.toggleEditMode();
  }
  if (store.playOrderMode) {
    store.togglePlayOrderMode();
  }

  if (history.length === 1) {
    router.push({ name: RouteNames.Overview });
  } else {
    router.go(-1);
  }
}

function addCurrentSheetToSetlist() {
  const { path } = router.currentRoute.value.params
  const relativePath = window.path.relative(store.sheetMusicFolder, path as string);
  const fileName = window.path.basename(relativePath);
  const folderName = relativePath.includes(window.path.sep) ? window.path.dirname(relativePath) : ""
  const folderPath = folderName.split(window.path.sep).filter((part) => part !== "")

  const setListsToAdd = store.setListsWrapper.setLists.filter((setList) => selectedSetLists.value[setList.id]);
  const setListsToRemove = store.setListsWrapper.setLists.filter((setList) => !selectedSetLists.value[setList.id]);



  setListsToAdd.forEach(list => {
    if (list.sheets.some(sheet => sheet.name === fileName && _.isEqual(sheet.path, folderPath))) {
      return; // Sheet already exists in the SetList
    }
    return list.sheets.push({
      isFile: true,
      name: fileName,
      path: folderPath,
      isSearch: false
    });
  })

  setListsToRemove.forEach(list => {
    const index = list.sheets.findIndex(sheet => sheet.name === fileName && _.isEqual(sheet.path, folderPath));
    if (index !== -1) {
      list.sheets.splice(index, 1);
    }
  });
  store.saveSetLists();

  addToSetListDialog.value = false;
}

const selectedSetLists = ref<Record<string, boolean>>({});
watch(addToSetListDialog, (newValue) => {
  if (newValue) {
    store.setListsWrapper.setLists.forEach(setList => {
      selectedSetLists.value[setList.id] = setList.sheets.some(sheet => {
        const { path } = router.currentRoute.value.params;
        const relativePath = window.path.relative(store.sheetMusicFolder, path as string);
        const fileName = window.path.basename(relativePath);
        const folderPath = relativePath.includes(window.path.sep) ? window.path.dirname(relativePath).split(window.path.sep) : []
        return sheet.name === fileName && _.isEqual(sheet.path, folderPath);
      });
    });
  }
}, { immediate: true });

const favorites = useFavorites();
/** The open sheet's favorite state, null until it is loaded. */
const favoriteCurrent = computed(() => {
  const current = favorites.current;
  const route = router.currentRoute.value;
  return current !== null && route.name === RouteNames.SheetViewer && current.pdfPath === route.params.path
    ? current
    : null;
});

/** Marks or unmarks the open sheet; with an unreadable `.config.json` it only shows why it cannot. */
function onToggleFavorite() {
  const current = favoriteCurrent.value;
  if (current === null || current.state === "outside") return;
  if (current.state === "unreadable") {
    if (current.error !== null) notices.show(current.error);
    return;
  }
  void favorites.set(current.pdfPath, !current.favorite);
}

function navToSettings() {
  dialog.value = false;
  router.push({ name: RouteNames.FolderSetup });
}
function onSwitchEditMode() {
  store.toggleEditMode();
}
function startSetListEditMode() {
  store.showEditSetListDialog = true;
}
function toggleSetListDeletionMode() {
  store.toggleSetListDeletionMode();
}
function toggleSetListSortMode() {
  store.toggleSetListSortMode();
}

const { setListsWrapper } = storeToRefs(store);
store.loadSetLists();
// Every change is offered for saving; the store saves only real changes of the loaded folder's set lists
// (not the load itself, not after a failed load, never into another folder).
watch(setListsWrapper, async () => {
  await store.saveSetLists();
}, { deep: true });

const showUpdateDialog = ref(false);
const updateDownloaded = ref(false);
const updateData = ref<Partial<UpdateData>>({});

async function restartForUpdate() {
  // A running migration stops after its current file; quitAndInstall must not start while markup is
  // unsaved: save it first, or let the user decide.
  await bulkMigration.cancelAndWait();
  if (!(await markupSaves.prepareToClose())) return;
  client.restartForUpdate.mutate();
}

function onReleaseNotesClick(event: MouseEvent) {
  const target = event.target as HTMLElement;
  const link = target.closest("a");
  if (link) {
    event.preventDefault();
    window.shell.openExternal(link.href);
  }
}

client.onNewVersion.subscribe(undefined, {
  onData: () => {
    showUpdateDialog.value = true
  }
})

client.onNewVersionDownloaded.subscribe(undefined, {
  onData: async (args) => {
    const version = `v${args.releaseName}`;

    const body = await fetch(`https://api.github.com/repos/sebbi08/sheet-music-viewer/releases/tags/${version}`)
      .then(res => res.json())
      .then(data => data.body as string)
      .catch(() => "No release notes found");

    args.releaseNotes = body;

    updateData.value = args
    updateDownloaded.value = true;
  }
})

client.checkForUpdates.query()


function getTitle() {
  if (router.currentRoute.value.name === RouteNames.SheetViewer) {
    return window.path.basename(router.currentRoute.value.params.path as string, ".pdf");
  }
  return `Sheet music viewer : ${appVersion.value}`
}
</script>

<style lang="less">
html {
  overflow: hidden !important;
  max-height: 100vh;
}

.setListDialog {
  .v-input__details {
    display: none;
  }

  .v-list-item {
    padding-top: 0;
    padding-bottom: 0;
  }
}

.searchFieldWrapper {
  max-width: 300px;
  min-width: 300px;
}

.v-card {
  user-select: none;
}
</style>
