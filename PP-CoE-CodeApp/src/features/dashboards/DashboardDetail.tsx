import { useEffect, useMemo, useRef, useState } from "react";
import {
  makeStyles,
  tokens,
  Text,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbButton,
  BreadcrumbDivider,
  Button,
  Switch,
  SplitButton,
  TabList,
  Tab,
  Menu,
  MenuTrigger,
  MenuButton,
  MenuPopover,
  MenuList,
  MenuItem,
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
  Input,
  Radio,
  RadioGroup,
  type SelectTabData,
  type SelectTabEvent,
} from "@fluentui/react-components";
import {
  AddRegular,
  ArrowClockwiseRegular,
  MoreHorizontalRegular,
} from "@fluentui/react-icons";
import { useNavigate, useParams } from "react-router-dom";
import {
  addTab,
  deleteTab,
  deleteTile,
  getDashboard,
  moveTileToTab,
  newId,
  newTileTemplate,
  renameTab,
  reorderTabs,
  upsertTile,
  updateDashboard,
  type Dashboard,
  type DashboardTab,
  type DashboardTile,
} from "../../data/dashboards";
import { invalidateInventoryCache } from "../../data/inventory";
import { createManagedAppsEstateSource } from "../../data/dashboardManagedAppSource";
import { ManagedAppsEstateFreshness } from "../../components/ManagedAppsEstateFreshness";
import { ErrorPane, LoadingPane } from "../../components/Status";
import { TileView } from "../../components/TileView";
import { TileEditorDialog } from "../../components/TileEditorDialog";
import { CreditReportTileEditor } from "../../components/credit-reports/CreditReportTileEditor";
import { CreditDashboardControls } from "../../components/credit-reports/CreditDashboardControls";
import { useCreditDashboard } from "../../components/credit-reports/useCreditDashboard";
import { CreditInventoryMatching } from "../../components/credit-reports/CreditInventoryMatching";
import { managedAppConsumptionLayout, newCreditReportTile } from "../../data/dashboardCreditReports";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalL,
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: tokens.spacingHorizontalL,
    flexWrap: "wrap",
  },
  headerText: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalXXS,
  },
  subtitle: {
    color: tokens.colorNeutralForeground3,
  },
  controls: {
    display: "flex",
    gap: tokens.spacingHorizontalM,
    alignItems: "center",
    flexWrap: "wrap",
  },
  tabBar: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingBottom: tokens.spacingVerticalXS,
    flexWrap: "wrap",
  },
  tabRow: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalXXS,
  },
  tabList: {
    minWidth: 0,
    maxWidth: "100%",
    overflowX: "auto",
  },
  newTabBtn: {
    marginLeft: tokens.spacingHorizontalS,
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
    gap: tokens.spacingHorizontalL,
    rowGap: tokens.spacingVerticalL,
    "@media (max-width: 800px)": { gridTemplateColumns: "minmax(0, 1fr)" },
  },
  xs: {
    gridColumn: "span 3",
    "@media (max-width: 800px)": { gridColumn: "span 1" },
  },
  small: {
    gridColumn: "span 4",
    "@media (max-width: 800px)": { gridColumn: "span 1" },
  },
  medium: {
    gridColumn: "span 6",
    "@media (max-width: 800px)": { gridColumn: "span 1" },
  },
  large: {
    gridColumn: "span 12",
    "@media (max-width: 800px)": { gridColumn: "span 1" },
  },
  empty: {
    color: tokens.colorNeutralForeground3,
    fontStyle: "italic",
    padding: tokens.spacingHorizontalL,
  },
});

type TabDeleteMode = "deleteTiles" | "moveTilesToFirstRemaining";

interface NewTabState {
  open: boolean;
  name: string;
}

interface RenameTabState {
  open: boolean;
  tabId: string | null;
  name: string;
}

interface DeleteTabState {
  open: boolean;
  tabId: string | null;
  mode: TabDeleteMode;
  tileCount: number;
}

export function DashboardDetail() {
  const styles = useStyles();
  const navigate = useNavigate();
  const { dashboardId } = useParams<{ dashboardId: string }>();
  const [dashboard, setDashboard] = useState<Dashboard | null | undefined>(undefined);
  const [editMode, setEditMode] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTile, setEditingTile] = useState<DashboardTile | null>(null);
  const [writeError, setWriteError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const persist = async (action: () => Promise<void>) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try { await action(); setWriteError(""); } catch (cause) { setWriteError(String(cause)); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [newTab, setNewTab] = useState<NewTabState>({ open: false, name: "" });
  const [renameState, setRenameState] = useState<RenameTabState>({
    open: false,
    tabId: null,
    name: "",
  });
  const [deleteState, setDeleteState] = useState<DeleteTabState>({
    open: false,
    tabId: null,
    mode: "moveTilesToFirstRemaining",
    tileCount: 0,
  });

  /** Bumped by the Refresh button to bypass the inventory cache and
   *  retrigger every tile's data fetch. */
  const [refreshKey, setRefreshKey] = useState(0);
  const managedAppsSource = useMemo(() => dashboardId ? createManagedAppsEstateSource() : undefined, [dashboardId]);
  const hasReportTiles = !!dashboard?.tiles.some((tile) => tile.source === "credit-report");
  const creditDashboard = useCreditDashboard(hasReportTiles);

  const handleRefreshAll = () => {
    invalidateInventoryCache();
    setRefreshKey((k) => k + 1);
  };

  useEffect(() => {
    if (!dashboardId) return;
    let cancelled = false;
    (async () => {
      if (cancelled) return;
      try { const value = await getDashboard(dashboardId); if (!cancelled) setDashboard(value); }
      catch (cause) { if (!cancelled) setWriteError(String(cause)); }
    })();
    return () => {
      cancelled = true;
    };
  }, [dashboardId]);

  // Self-repair via derivation: `currentTabId` is the user's last selection
  // when it still references a real tab, otherwise the first tab. Switching
  // dashboards, deleting the active tab, or hot-reload all fall back to the
  // first tab automatically without a setState-in-effect cascade.
  const tabs: DashboardTab[] = useMemo(
    () => dashboard?.tabs ?? [],
    [dashboard?.tabs],
  );
  const currentTabId = useMemo(() => {
    if (tabs.length === 0) return null;
    if (activeTabId && tabs.some((t) => t.id === activeTabId)) return activeTabId;
    return tabs[0].id;
  }, [tabs, activeTabId]);

  const refresh = async () => {
    if (!dashboardId) return;
    setDashboard(await getDashboard(dashboardId));
  };

  const visibleTiles = useMemo(
    () =>
      dashboard
        ? dashboard.tiles.filter((t) => t.tabId === currentTabId)
        : [],
    [dashboard, currentTabId],
  );
  const showAgentMatching = visibleTiles.some((tile) => tile.source === "credit-report" && (
    tile.creditReport?.scope !== "managed-apps" && (tile.creditReport?.view === "family" || tile.creditReport?.dimension === "family" || tile.creditReport?.dimension === "group")
  ));
  const showAppMatching = visibleTiles.some((tile) => tile.source === "credit-report" && tile.creditReport?.scope === "managed-apps");
  const comparisonTabId = dashboard?.tiles.find((tile) => tile.creditReport?.view === "family")?.tabId;
  const hasAppTiles = !!dashboard?.tiles.some((tile) => tile.source === "credit-report" && tile.creditReport?.scope === "managed-apps");
  const handleAddAppTab = () => void persist(async () => {
    if (!dashboardId || !dashboard) return;
    const layout = managedAppConsumptionLayout(newId("tab"));
    const updated = await updateDashboard(dashboardId, { tabs: [...dashboard.tabs ?? [], ...layout.tabs], tiles: [...dashboard.tiles, ...layout.tiles] });
    setDashboard(updated);
    if (updated) setActiveTabId(layout.tabs[0].id);
  });

  const openNewTile = () => {
    if (!currentTabId) return;
    setEditingTile(newTileTemplate(currentTabId));
    setEditorOpen(true);
  };
  const openNewReportTile = () => {
    if (!currentTabId) return;
    setEditingTile(newCreditReportTile(currentTabId));
    setEditorOpen(true);
  };

  const openEditTile = (tile: DashboardTile) => {
    setEditingTile(tile);
    setEditorOpen(true);
  };

  const handleSaveTile = (tile: DashboardTile) => void persist(async () => {
    if (!dashboardId) return;
    // Preserve the tile's tab when editing; new tiles already carry the
    // active tabId from newTileTemplate(currentTabId).
    const next: DashboardTile = tile.tabId
      ? tile
      : { ...tile, tabId: currentTabId ?? undefined };
    await upsertTile(dashboardId, next);
    setEditorOpen(false);
    setEditingTile(null);
    await refresh();
  });

  const handleDeleteTile = (tileId: string, title: string) => void persist(async () => {
    if (!dashboardId) return;
    if (!window.confirm(`Delete tile "${title}"?`)) return;
    await deleteTile(dashboardId, tileId);
    await refresh();
  });

  const handleDuplicateTile = (tile: DashboardTile) => void persist(async () => {
    if (!dashboardId) return;
    const copy: DashboardTile = {
      ...tile,
      id: newId("t"),
      title: `${tile.title} (copy)`,
    };
    await upsertTile(dashboardId, copy);
    await refresh();
  });

  const handleMoveTileToTab = (tileId: string, tabId: string) => void persist(async () => {
    if (!dashboardId) return;
    await moveTileToTab(dashboardId, tileId, tabId);
    await refresh();
  });

  const onTabSelect = (_e: SelectTabEvent, data: SelectTabData) => {
    setActiveTabId(String(data.value));
  };

  const openNewTabDialog = () =>
    setNewTab({ open: true, name: `Tab ${tabs.length + 1}` });

  const handleCreateTab = () => void persist(async () => {
    if (!dashboardId) return;
    const created = await addTab(dashboardId, newTab.name);
    setNewTab({ open: false, name: "" });
    await refresh();
    if (created) setActiveTabId(created.id);
  });

  const openRenameDialog = (tab: DashboardTab) =>
    setRenameState({ open: true, tabId: tab.id, name: tab.name });

  const handleRenameTab = () => void persist(async () => {
    if (!dashboardId || !renameState.tabId) return;
    await renameTab(dashboardId, renameState.tabId, renameState.name);
    setRenameState({ open: false, tabId: null, name: "" });
    await refresh();
  });

  const openDeleteDialog = (tab: DashboardTab) => {
    const tileCount = dashboard?.tiles.filter((t) => t.tabId === tab.id).length ?? 0;
    setDeleteState({
      open: true,
      tabId: tab.id,
      mode: tileCount > 0 ? "moveTilesToFirstRemaining" : "deleteTiles",
      tileCount,
    });
  };

  const handleDeleteTab = () => void persist(async () => {
    if (!dashboardId || !deleteState.tabId) return;
    await deleteTab(dashboardId, deleteState.tabId, deleteState.mode);
    // When the deleted tab IS the active tab, the self-repair effect will
    // re-select the first remaining tab on the next render.
    setDeleteState({
      open: false,
      tabId: null,
      mode: "moveTilesToFirstRemaining",
      tileCount: 0,
    });
    await refresh();
  });

  const handleMoveTab = (tabId: string, direction: -1 | 1) => void persist(async () => {
    if (!dashboardId) return;
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const target = idx + direction;
    if (target < 0 || target >= tabs.length) return;
    const next = tabs.map((t) => t.id);
    next.splice(idx, 1);
    next.splice(target, 0, tabId);
    await reorderTabs(dashboardId, next);
    await refresh();
  });

  const gridClass = useMemo(() => styles.grid, [styles.grid]);

  if (dashboard === undefined) return writeError ? <ErrorPane title="Dashboard could not be loaded" message={writeError} /> : <LoadingPane label="Loading dashboard…" />;
  if (dashboard === null)
    return (
      <ErrorPane
        title="Dashboard not found"
        message="This dashboard may have been deleted or is not accessible to your account."
      />
    );

  const sizeClass = (size: DashboardTile["size"]) =>
    size === "xs"
      ? styles.xs
      : size === "small"
      ? styles.small
      : size === "large"
      ? styles.large
      : styles.medium;

  const showTabBar = tabs.length > 1 || editMode;

  return (
    <div className={styles.root}>
      {writeError && <ErrorPane title="Configuration operation failed" message={writeError} />}
      {saving && <Text role="status">Saving configuration…</Text>}
      <Breadcrumb size="medium">
        <BreadcrumbItem>
          <BreadcrumbButton onClick={() => navigate("/dashboards")}>
            Dashboards
          </BreadcrumbButton>
        </BreadcrumbItem>
        <BreadcrumbDivider />
        <BreadcrumbItem>
          <BreadcrumbButton current>{dashboard.name}</BreadcrumbButton>
        </BreadcrumbItem>
      </Breadcrumb>

      <div className={styles.header}>
        <div className={styles.headerText}>
          <Text size={600} weight="semibold">
            {dashboard.name}
          </Text>
          {dashboard.description && (
            <Text className={styles.subtitle}>{dashboard.description}</Text>
          )}
          {managedAppsSource && dashboard.tiles.some((tile) => tile.computed?.aggregatorId === "managedApps.estate") && (
            <ManagedAppsEstateFreshness source={managedAppsSource} />
          )}
        </div>
        <div className={styles.controls}>
          {hasReportTiles && !hasAppTiles && <Button onClick={handleAddAppTab}>Add managed app tab</Button>}
          <Button icon={<ArrowClockwiseRegular />} onClick={handleRefreshAll}>
            Refresh
          </Button>
          <Switch
            checked={editMode}
            onChange={(_e, data) => setEditMode(data.checked)}
            label="Edit mode"
          />
          {editMode && (
            <Menu>
              <MenuTrigger disableButtonEnhancement>{(triggerProps) =>
                <SplitButton appearance="primary" icon={<AddRegular />} menuButton={triggerProps}
                  primaryActionButton={{ onClick: hasReportTiles ? openNewReportTile : openNewTile }}>Add tile</SplitButton>
              }</MenuTrigger>
              <MenuPopover><MenuList>
                <MenuItem onClick={openNewReportTile}>Report tile</MenuItem>
                <MenuItem onClick={openNewTile}>Inventory or query tile</MenuItem>
              </MenuList></MenuPopover>
            </Menu>
          )}
        </div>
      </div>

      {hasReportTiles && <CreditDashboardControls dashboard={creditDashboard} matchingInline={showAgentMatching || showAppMatching} managedApps={showAppMatching}
        onCompare={comparisonTabId ? () => setActiveTabId(comparisonTabId) : undefined}
        onManage={() => navigate("/cost-controls/power-platform?workspace=captures")} />}

      {showTabBar && (
        <div className={styles.tabBar}>
          <TabList
            className={styles.tabList}
            selectedValue={currentTabId ?? undefined}
            onTabSelect={onTabSelect}
          >
            {tabs.map((tab) => (
              <Tab key={tab.id} value={tab.id}>
                {tab.name}
              </Tab>
            ))}
          </TabList>
          {editMode && (
            <div className={styles.tabRow}>
              {currentTabId && tabs.length > 0 && (
                <Menu>
                  <MenuTrigger disableButtonEnhancement>
                    <MenuButton
                      appearance="subtle"
                      icon={<MoreHorizontalRegular />}
                      size="small"
                      aria-label={`Actions for tab ${
                        tabs.find((t) => t.id === currentTabId)?.name ?? ""
                      }`}
                    />
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      <MenuItem
                        onClick={() => {
                          const t = tabs.find((x) => x.id === currentTabId);
                          if (t) openRenameDialog(t);
                        }}
                      >
                        Rename
                      </MenuItem>
                      <MenuItem
                        disabled={tabs.findIndex((t) => t.id === currentTabId) <= 0}
                        onClick={() => handleMoveTab(currentTabId, -1)}
                      >
                        Move left
                      </MenuItem>
                      <MenuItem
                        disabled={
                          tabs.findIndex((t) => t.id === currentTabId) >= tabs.length - 1
                        }
                        onClick={() => handleMoveTab(currentTabId, 1)}
                      >
                        Move right
                      </MenuItem>
                      <MenuItem
                        disabled={tabs.length <= 1}
                        onClick={() => {
                          const t = tabs.find((x) => x.id === currentTabId);
                          if (t) openDeleteDialog(t);
                        }}
                      >
                        Delete tab…
                      </MenuItem>
                    </MenuList>
                  </MenuPopover>
                </Menu>
              )}
              <Button
                size="small"
                appearance="subtle"
                icon={<AddRegular />}
                onClick={openNewTabDialog}
                className={styles.newTabBtn}
              >
                New tab
              </Button>
            </div>
          )}
        </div>
      )}

      {showAgentMatching && <CreditInventoryMatching dashboard={creditDashboard} />}
      {showAppMatching && <CreditInventoryMatching dashboard={creditDashboard} managedApps />}
      {visibleTiles.length === 0 ? (
        <div className={styles.empty}>
          {tabs.length > 1 ? "No tiles in this tab yet." : "No tiles yet."}{" "}
          {editMode ? (
            "Click \u201cAdd tile\u201d to create one."
          ) : (
            <>
              Turn on <strong>Edit mode</strong> to add tiles.
            </>
          )}
        </div>
      ) : (
        <div className={gridClass}>
          {visibleTiles.map((tile) => (
            <div key={tile.id} className={sizeClass(tile.size)}>
              <TileView
                tile={tile}
                editable={editMode}
                tabs={tabs}
                onMoveToTab={(tabId) => handleMoveTileToTab(tile.id, tabId)}
                onEdit={() => openEditTile(tile)}
                onDelete={() => handleDeleteTile(tile.id, tile.title)}
                onDuplicate={() => handleDuplicateTile(tile)}
                refreshKey={refreshKey}
                managedAppsSource={managedAppsSource}
                creditReportSource={creditDashboard.source}
              />
            </div>
          ))}
        </div>
      )}

      {editingTile?.source === "credit-report" && editorOpen && <CreditReportTileEditor key={editingTile.id} tile={editingTile} source={creditDashboard.source}
        onClose={() => { setEditorOpen(false); setEditingTile(null); }} onSave={handleSaveTile} saving={saving} saveError={writeError} />}
      {editingTile && editingTile.source !== "credit-report" && (
        <TileEditorDialog
          managedAppsSource={managedAppsSource}
          refreshKey={refreshKey}
          open={editorOpen}
          initialTile={editingTile}
          onClose={() => {
            setEditorOpen(false);
            setEditingTile(null);
          }}
          onSave={handleSaveTile}
          saving={saving}
          saveError={writeError}
        />
      )}

      <Dialog
        open={newTab.open}
        onOpenChange={(_e, data) =>
          !data.open && !saving && setNewTab({ open: false, name: "" })
        }
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>New tab</DialogTitle>
            <DialogContent>
              {writeError && <Text role="alert">{writeError}</Text>}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  Tab name
                </Text>
                <Input
                  value={newTab.name}
                  onChange={(_e, data) =>
                    setNewTab((s) => ({ ...s, name: data.value }))
                  }
                  placeholder="e.g. Lifecycle"
                />
              </div>
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                disabled={saving}
                onClick={() => setNewTab({ open: false, name: "" })}
              >
                Cancel
              </Button>
              <Button appearance="primary" disabled={saving} onClick={handleCreateTab}>
                Create
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog
        open={renameState.open}
        onOpenChange={(_e, data) =>
          !data.open && !saving && setRenameState({ open: false, tabId: null, name: "" })
        }
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Rename tab</DialogTitle>
            <DialogContent>
              {writeError && <Text role="alert">{writeError}</Text>}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  Tab name
                </Text>
                <Input
                  value={renameState.name}
                  onChange={(_e, data) =>
                    setRenameState((s) => ({ ...s, name: data.value }))
                  }
                />
              </div>
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() =>
                  setRenameState({ open: false, tabId: null, name: "" })
                }
              >
                Cancel
              </Button>
              <Button appearance="primary" disabled={saving} onClick={handleRenameTab}>
                Save
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog
        open={deleteState.open}
        onOpenChange={(_e, data) =>
          !data.open && !saving &&
          setDeleteState({
            open: false,
            tabId: null,
            mode: "moveTilesToFirstRemaining",
            tileCount: 0,
          })
        }
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Delete tab</DialogTitle>
            <DialogContent>
              {writeError && <Text role="alert">{writeError}</Text>}
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <Text>
                  {deleteState.tileCount === 0 ? (
                    <>This tab has no tiles. Delete it?</>
                  ) : (
                    <>
                      This tab contains <strong>{deleteState.tileCount}</strong>{" "}
                      tile{deleteState.tileCount === 1 ? "" : "s"}. What should
                      happen to {deleteState.tileCount === 1 ? "it" : "them"}?
                    </>
                  )}
                </Text>
                {deleteState.tileCount > 0 && (
                  <RadioGroup
                    value={deleteState.mode}
                    onChange={(_e, data) =>
                      setDeleteState((s) => ({
                        ...s,
                        mode: data.value as TabDeleteMode,
                      }))
                    }
                  >
                    <Radio
                      value="moveTilesToFirstRemaining"
                      label="Move tiles to the first remaining tab"
                    />
                    <Radio value="deleteTiles" label="Delete the tiles too" />
                  </RadioGroup>
                )}
              </div>
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() =>
                  setDeleteState({
                    open: false,
                    tabId: null,
                    mode: "moveTilesToFirstRemaining",
                    tileCount: 0,
                  })
                }
              >
                Cancel
              </Button>
              <Button appearance="primary" disabled={saving} onClick={handleDeleteTab}>
                Delete tab
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
