import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { WindowTopBar } from './components/layout/WindowTopBar';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { VMGrid } from './components/vm/VMGrid';
import { AddVMModal } from './components/vm/AddVMModal';
import { EditVMModal } from './components/vm/EditVMModal';
import { ConfirmDialog } from './components/common/ConfirmDialog';
import { SettingsBackupModal } from './components/vault/SettingsBackupPanel';
import { api } from './api/client';
import type { VM, ActiveSession, AddVMFormData, NavigationTab } from './types';

// Lazy-load heavy views so startup only parses/mounts the initial VMs screen
const TerminalTabs = lazy(() =>
  import('./components/terminal/TerminalTabs').then((m) => ({ default: m.TerminalTabs }))
);
const QueryConsole = lazy(() =>
  import('./components/QueryConsole').then((m) => ({ default: m.QueryConsole }))
);
const RedisManagementPage = lazy(() =>
  import('./components/RedisManagementPage').then((m) => ({ default: m.RedisManagementPage }))
);
const VaultView = lazy(() =>
  import('./components/vault/VaultView').then((m) => ({ default: m.VaultView }))
);

function TabLoadingFallback() {
  return (
    <div className="flex-1 flex items-center justify-center h-full text-xs text-gray-500 dark:text-gray-400">
      Loading workspace...
    </div>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavigationTab>('vms');
  const [visitedTabs, setVisitedTabs] = useState<Record<NavigationTab, boolean>>({
    vms: true,
    terminal: false,
    database: false,
    redis: false,
    vault: false,
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const handleSelectTab = useCallback((tab: NavigationTab) => {
    setActiveTab(tab);
    setVisitedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
  }, []);

  // VM state
  const [vms, setVms] = useState<VM[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isProbing, setIsProbing] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [editVm, setEditVm] = useState<VM | null>(null);
  const [deleteVmTarget, setDeleteVmTarget] = useState<VM | null>(null);
  const [isDeletingVm, setIsDeletingVm] = useState(false);
  const [deleteVmError, setDeleteVmError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [backOnlineNotice, setBackOnlineNotice] = useState<boolean>(false);

  // Active terminal sessions
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [activeSessionID, setActiveSessionID] = useState<string | null>(null);

  const loadVMs = useCallback(async () => {
    try {
      const list = await api.listVMs();
      setVms(list || []);
    } catch (err) {
      console.error('Failed to load VMs:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVMs();

    const wailsRuntime = (window as any).runtime;
    if (wailsRuntime && wailsRuntime.EventsOn) {
      wailsRuntime.EventsOn('vm:health:update', (updates: Record<string, { status: string; latencyMs: number }>) => {
        setVms((prev) =>
          prev.map((vm) => {
            const u = updates[vm.id];
            if (u) {
              return { ...vm, status: u.status, lastLatencyMs: u.latencyMs };
            }
            return vm;
          })
        );
      });
    }

    const handleDataReset = () => {
      setVms([]);
      setSessions([]);
      setActiveSessionID(null);
      setEditVm(null);
      setDeleteVmTarget(null);
      loadVMs();
    };
    const handleSettingsImported = () => {
      loadVMs();
    };
    window.addEventListener('conx:data-reset', handleDataReset);
    window.addEventListener('conx:settings-imported', handleSettingsImported);

    return () => {
      window.removeEventListener('conx:data-reset', handleDataReset);
      window.removeEventListener('conx:settings-imported', handleSettingsImported);
      if (wailsRuntime && wailsRuntime.EventsOff) {
        wailsRuntime.EventsOff('vm:health:update');
      }
    };
  }, [loadVMs]);

  const handleRefreshHealth = useCallback(async () => {
    setIsProbing(true);
    try {
      const updates = await api.refreshHealth();
      if (updates) {
        setVms((prev) =>
          prev.map((vm) => {
            const u = updates[vm.id];
            if (u) {
              return { ...vm, status: u.status, lastLatencyMs: u.latencyMs };
            }
            return vm;
          })
        );
      }
    } catch (err) {
      console.error('Probe error:', err);
    } finally {
      setIsProbing(false);
    }
  }, []);

  // Global network offline/online detection + automatic VM health re-probe on reconnect
  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const handleOffline = () => {
      if (hideTimer) clearTimeout(hideTimer);
      setBackOnlineNotice(false);
      setIsOffline(true);
    };
    const handleOnline = () => {
      setIsOffline(false);
      setBackOnlineNotice(true);
      handleRefreshHealth();
      hideTimer = setTimeout(() => setBackOnlineNotice(false), 3500);
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [handleRefreshHealth]);

  const handleAddVM = async (formData: AddVMFormData) => {
    const portNum = parseInt(formData.port, 10);
    const vmPayload = {
      id: '',
      name: formData.name.trim(),
      host: formData.host.trim(),
      port: portNum,
      username: formData.username.trim(),
      tags: formData.tags.trim(),
      status: 'offline',
      lastLatencyMs: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await api.saveVM(vmPayload, formData.password, '');
    await loadVMs();
  };

  const handleEditSubmit = async (data: {
    id: string;
    name: string;
    host: string;
    port: number;
    username: string;
    password: string;
    tags: string;
  }) => {
    const vmPayload = {
      id: data.id,
      name: data.name.trim(),
      host: data.host.trim(),
      port: data.port,
      username: data.username.trim(),
      tags: data.tags.trim(),
    };

    await api.saveVM(vmPayload, data.password, '');

    // Synchronize active terminal tabs if name or host was updated
    setSessions((prev) =>
      prev.map((s) =>
        s.vmID === data.id
          ? { ...s, vmName: data.name.trim(), host: data.host.trim() }
          : s
      )
    );

    await loadVMs();
  };

  const handleRequestDeleteVM = (id: string) => {
    const target = vms.find((vm) => vm.id === id) || null;
    if (!target) return;
    setDeleteVmError(null);
    setDeleteVmTarget(target);
  };

  const handleConfirmDeleteVM = async () => {
    if (!deleteVmTarget) return;
    setIsDeletingVm(true);
    setDeleteVmError(null);
    try {
      await api.deleteVM(deleteVmTarget.id);
      setSessions((prev) => prev.filter((s) => s.vmID !== deleteVmTarget.id));
      setDeleteVmTarget(null);
      await loadVMs();
    } catch (err: any) {
      setDeleteVmError(err?.message || String(err) || 'Failed to delete VM');
    } finally {
      setIsDeletingVm(false);
    }
  };

  const handleConnectSSH = (vm: VM) => {
    handleSelectTab('terminal');

    const existing = sessions.find((s) => s.vmID === vm.id);
    if (existing) {
      setActiveSessionID(existing.sessionID);
      return;
    }

    const newSessionID = `${vm.id}-${Date.now()}`;
    const newSession: ActiveSession = {
      sessionID: newSessionID,
      vmID: vm.id,
      vmName: vm.name,
      host: vm.host,
    };

    setSessions((prev) => [...prev, newSession]);
    setActiveSessionID(newSessionID);
  };

  const handleCloseSession = (sessionID: string) => {
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.sessionID !== sessionID);
      if (activeSessionID === sessionID) {
        setActiveSessionID(remaining.length > 0 ? remaining[0].sessionID : null);
      }
      return remaining;
    });
  };

  return (
    <div className="h-screen flex flex-col bg-gray-100 dark:bg-gray-900 text-gray-900 dark:text-gray-100 overflow-hidden">
      {/* Top Window Bar: Traffic Lights & Draggable Space (Spotify Style) */}
      <WindowTopBar
        sidebarCollapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
      />

      {/* Main Workspace (Sidebar + Content Panel) */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Sidebar Navigation */}
        <Sidebar
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          sidebarCollapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
          vmCount={vms.length}
          activeSessionCount={sessions.length}
        />

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {/* Top Header Navbar */}
          <Header
            activeTab={activeTab}
            onOpenSettingsModal={() => setIsSettingsModalOpen(true)}
          />

          {/* Global Network Status Banner */}
          {isOffline && (
            <div className="px-6 py-1.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800/70 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300 flex-shrink-0">
              <WifiOff className="w-3.5 h-3.5 flex-shrink-0" />
              <span>You are offline — active SSH sessions and VM health checks will automatically reconnect when network returns.</span>
            </div>
          )}
          {!isOffline && backOnlineNotice && (
            <div className="px-6 py-1.5 bg-emerald-50 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-800/70 flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300 flex-shrink-0">
              <Wifi className="w-3.5 h-3.5 flex-shrink-0" />
              <span>Back online — refreshing VM health and reconnecting active sessions...</span>
            </div>
          )}

        {/* Tab Body */}
        <main
          className={`flex-1 ${
            activeTab === 'redis' || activeTab === 'database'
              ? 'p-3 overflow-hidden flex flex-col min-h-0'
              : activeTab === 'terminal'
              ? 'p-4 md:p-6 overflow-hidden flex flex-col min-h-0'
              : 'p-4 md:p-6 overflow-auto'
          }`}
        >
          {activeTab === 'vms' && (
            <VMGrid
              vms={vms}
              isLoading={isLoading}
              isProbing={isProbing}
              onRefreshHealth={handleRefreshHealth}
              onOpenAddModal={() => setIsAddModalOpen(true)}
              onConnect={handleConnectSSH}
              onEdit={setEditVm}
              onDelete={handleRequestDeleteVM}
            />
          )}

          {/* Terminal Tabs (lazy-mounted on first visit, then kept mounted so SSH sessions persist) */}
          {visitedTabs.terminal && (
            <div className={activeTab === 'terminal' ? 'flex-1 flex flex-col min-h-0 h-full' : 'hidden'}>
              <Suspense fallback={<TabLoadingFallback />}>
                <TerminalTabs
                  sessions={sessions}
                  activeSessionID={activeTab === 'terminal' ? activeSessionID : null}
                  onSelectSession={setActiveSessionID}
                  onCloseSession={handleCloseSession}
                  onNavigateToVMs={() => handleSelectTab('vms')}
                />
              </Suspense>
            </div>
          )}

          {/* Database Management Page (lazy-mounted on first visit, then kept mounted so open tabs & results persist) */}
          {visitedTabs.database && (
            <div className={activeTab === 'database' ? 'h-full flex flex-col min-h-0' : 'hidden'}>
              <Suspense fallback={<TabLoadingFallback />}>
                <QueryConsole />
              </Suspense>
            </div>
          )}

          {/* Redis Management Page (lazy-mounted on first visit, then kept mounted so keys & open tabs persist) */}
          {visitedTabs.redis && (
            <div className={activeTab === 'redis' ? 'h-full flex flex-col min-h-0' : 'hidden'}>
              <Suspense fallback={<TabLoadingFallback />}>
                <RedisManagementPage />
              </Suspense>
            </div>
          )}

          {activeTab === 'vault' && (
            <Suspense fallback={<TabLoadingFallback />}>
              <VaultView />
            </Suspense>
          )}
        </main>
      </div>
    </div>

      {/* Add VM Modal */}
      <AddVMModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSubmit={handleAddVM}
      />

      {/* Edit VM Modal */}
      {editVm && (
        <EditVMModal
          vm={editVm}
          onClose={() => setEditVm(null)}
          onSubmit={handleEditSubmit}
        />
      )}
      {/* Delete VM Confirmation Modal */}
      <ConfirmDialog
        isOpen={Boolean(deleteVmTarget)}
        title="Delete Virtual Machine"
        message={
          <>
            Are you sure you want to delete{' '}
            <span className="font-semibold text-gray-900 dark:text-gray-100">
              {deleteVmTarget?.name}
            </span>
            {deleteVmTarget?.host ? ` (${deleteVmTarget.host})` : ''}? This will remove the VM
            profile, stored credentials, and close any active SSH sessions for it. This action
            cannot be undone.
          </>
        }
        confirmLabel="Delete"
        variant="danger"
        isBusy={isDeletingVm}
        error={deleteVmError}
        onConfirm={handleConfirmDeleteVM}
        onCancel={() => {
          setDeleteVmTarget(null);
          setDeleteVmError(null);
        }}
      />

      {/* Import / Export Settings Modal */}
      <SettingsBackupModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
      />
    </div>
  );
}
