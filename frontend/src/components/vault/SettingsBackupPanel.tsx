import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Download, Upload, Copy, Check, FileJson, AlertCircle, CheckCircle2, X, RefreshCw } from 'lucide-react';
import { api } from '../../api/client';
import { ConfirmDialog } from '../common/ConfirmDialog';
import {
  SettingsItemPicker,
  type SettingsCategoryGroup,
  type SettingsCategoryKey,
  type SelectableSettingsItem,
} from './SettingsItemPicker';
import type { SettingsExportOptions, SettingsImportOptions, SettingsImportResult } from '../../types';

interface SettingsBackupPanelProps {
  onImported?: (result: SettingsImportResult) => void;
}

type SelectionMap = Record<SettingsCategoryKey, Set<string>>;

const emptySelection = (): SelectionMap => ({
  vms: new Set<string>(),
  databases: new Set<string>(),
  redis: new Set<string>(),
});

function stableItemKey(rawId: unknown, idx: number): string {
  const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
  return trimmed || `idx:${idx}`;
}

function toVMItem(v: any, idx: number): SelectableSettingsItem {
  const id = stableItemKey(v.id, idx);
  const host = v.host || '';
  const port = v.port || 22;
  const user = v.username ? `${v.username}@` : '';
  const title = v.name || `${host}:${port}`;
  const subtitle = `${user}${host}:${port}`;
  const badge = v.tags ? String(v.tags).split(',')[0].trim() : undefined;
  return {
    id,
    title,
    subtitle,
    badge: badge || undefined,
    searchText: `${title} ${host} ${v.username || ''} ${v.tags || ''}`.toLowerCase(),
  };
}

function toDatabaseItem(d: any, idx: number): SelectableSettingsItem {
  const id = stableItemKey(d.id, idx);
  const dbType = d.type || d.dbType || 'db';
  const host = d.host || '';
  const port = d.port || '';
  const title = d.name || d.label || (port ? `${host}:${port}` : host);
  const dbSuffix = d.databaseName ? ` / ${d.databaseName}` : '';
  const subtitle =
    String(dbType).toLowerCase().includes('sqlite')
      ? host
      : `${host}${port ? `:${port}` : ''}${dbSuffix}`;
  return {
    id,
    title,
    subtitle,
    badge: String(dbType),
    searchText: `${title} ${dbType} ${host} ${d.databaseName || ''} ${d.username || ''}`.toLowerCase(),
  };
}

function toRedisItem(r: any, idx: number): SelectableSettingsItem {
  const id = stableItemKey(r.id, idx);
  const host = r.host || '';
  const port = r.port || 6379;
  const title = r.name || `${host}:${port}`;
  const subtitle = `${host}:${port}`;
  const badge = `DB ${r.defaultDb ?? 0}${r.useTls ? ' · TLS' : ''}`;
  return {
    id,
    title,
    subtitle,
    badge,
    searchText: `${title} ${host} ${port} db${r.defaultDb ?? 0}`.toLowerCase(),
  };
}

function selectionFromGroups(groups: SettingsCategoryGroup[]): SelectionMap {
  const map = emptySelection();
  for (const g of groups) {
    map[g.key] = new Set(g.items.map((it) => it.id));
  }
  return map;
}

export const SettingsBackupPanel: React.FC<SettingsBackupPanelProps> = ({ onImported }) => {
  // --- Export state ---
  const [exportGroups, setExportGroups] = useState<SettingsCategoryGroup[]>([
    { key: 'vms', label: 'Virtual Machines (SSH)', items: [] },
    { key: 'databases', label: 'Database Connections', items: [] },
    { key: 'redis', label: 'Redis Connections', items: [] },
  ]);
  const [exportSelected, setExportSelected] = useState<SelectionMap>(emptySelection);
  const [isLoadingExportItems, setIsLoadingExportItems] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [exportedJsonPreview, setExportedJsonPreview] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [exportStatus, setExportStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // --- Import state ---
  const [importJsonText, setImportJsonText] = useState('');
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [importSelected, setImportSelected] = useState<SelectionMap>(emptySelection);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Load current local items for the Export item picker
  const loadExportCatalog = useCallback(async () => {
    setIsLoadingExportItems(true);
    try {
      const [vmsRes, dbsRes, redisRes] = await Promise.all([
        api.listVMs().catch(() => []),
        api.listDatabases().catch(() => []),
        api.listRedisConnections().catch(() => []),
      ]);

      const nextGroups: SettingsCategoryGroup[] = [
        {
          key: 'vms',
          label: 'Virtual Machines (SSH)',
          items: (vmsRes || []).map(toVMItem),
        },
        {
          key: 'databases',
          label: 'Database Connections',
          items: (dbsRes || []).map(toDatabaseItem),
        },
        {
          key: 'redis',
          label: 'Redis Connections',
          items: (redisRes || []).map(toRedisItem),
        },
      ];
      setExportGroups(nextGroups);
      setExportSelected(selectionFromGroups(nextGroups));
    } finally {
      setIsLoadingExportItems(false);
    }
  }, []);

  useEffect(() => {
    loadExportCatalog();
    const onRefresh = () => loadExportCatalog();
    window.addEventListener('conx:settings-imported', onRefresh);
    window.addEventListener('conx:data-reset', onRefresh);
    return () => {
      window.removeEventListener('conx:settings-imported', onRefresh);
      window.removeEventListener('conx:data-reset', onRefresh);
    };
  }, [loadExportCatalog]);

  // Parse loaded Import JSON into selectable groups
  const parsedImport = useMemo(() => {
    if (!importJsonText.trim()) {
      return { valid: true, empty: true, groups: [] as SettingsCategoryGroup[] };
    }
    try {
      const obj = JSON.parse(importJsonText);
      const vms = Array.isArray(obj.vms) ? obj.vms.map(toVMItem) : [];
      const dbs = Array.isArray(obj.databases) ? obj.databases.map(toDatabaseItem) : [];
      const redis = Array.isArray(obj.redis) ? obj.redis.map(toRedisItem) : [];
      return {
        valid: true,
        empty: false,
        groups: [
          { key: 'vms' as const, label: 'Virtual Machines (SSH)', items: vms },
          { key: 'databases' as const, label: 'Database Connections', items: dbs },
          { key: 'redis' as const, label: 'Redis Connections', items: redis },
        ],
      };
    } catch {
      return { valid: false, empty: false, groups: [] as SettingsCategoryGroup[] };
    }
  }, [importJsonText]);

  // Auto-select all parsed items whenever new valid JSON is loaded
  useEffect(() => {
    if (parsedImport.valid && !parsedImport.empty) {
      setImportSelected(selectionFromGroups(parsedImport.groups));
    } else {
      setImportSelected(emptySelection());
    }
  }, [parsedImport]);

  const toggleItemIn = (
    setter: React.Dispatch<React.SetStateAction<SelectionMap>>,
    category: SettingsCategoryKey,
    id: string
  ) => {
    setter((prev) => {
      const nextSet = new Set(prev[category]);
      if (nextSet.has(id)) nextSet.delete(id);
      else nextSet.add(id);
      return { ...prev, [category]: nextSet };
    });
  };

  const toggleCategoryIn = (
    setter: React.Dispatch<React.SetStateAction<SelectionMap>>,
    category: SettingsCategoryKey,
    ids: string[],
    selectAll: boolean
  ) => {
    setter((prev) => {
      const nextSet = new Set(prev[category]);
      for (const id of ids) {
        if (selectAll) nextSet.add(id);
        else nextSet.delete(id);
      }
      return { ...prev, [category]: nextSet };
    });
  };

  const exportSelectedCount = useMemo(
    () =>
      exportSelected.vms.size +
      exportSelected.databases.size +
      exportSelected.redis.size,
    [exportSelected]
  );

  const importSelectedCount = useMemo(
    () =>
      importSelected.vms.size +
      importSelected.databases.size +
      importSelected.redis.size,
    [importSelected]
  );

  const buildExportOptions = (): SettingsExportOptions => {
    const vmIds = Array.from(exportSelected.vms);
    const databaseIds = Array.from(exportSelected.databases);
    const redisIds = Array.from(exportSelected.redis);
    return {
      includeVMs: vmIds.length > 0,
      includeDatabases: databaseIds.length > 0,
      includeRedis: redisIds.length > 0,
      vmIds,
      databaseIds,
      redisIds,
    };
  };

  const buildImportOptions = (): SettingsImportOptions => {
    const vmIds = Array.from(importSelected.vms);
    const databaseIds = Array.from(importSelected.databases);
    const redisIds = Array.from(importSelected.redis);
    return {
      includeVMs: vmIds.length > 0,
      includeDatabases: databaseIds.length > 0,
      includeRedis: redisIds.length > 0,
      replaceExisting,
      vmIds,
      databaseIds,
      redisIds,
    };
  };

  const handleExportFile = async () => {
    if (exportSelectedCount === 0) {
      setExportStatus({ type: 'error', message: 'Please select at least one item to export.' });
      return;
    }
    setIsExporting(true);
    setExportStatus(null);
    try {
      const savedPath = await api.exportSettingsToFile(buildExportOptions());
      if (savedPath) {
        setExportStatus({
          type: 'success',
          message: `Exported ${exportSelectedCount} item(s) to ${savedPath}`,
        });
      }
    } catch (err: any) {
      setExportStatus({ type: 'error', message: err?.message || String(err) });
    } finally {
      setIsExporting(false);
    }
  };

  const handlePreviewAndCopy = async () => {
    if (exportSelectedCount === 0) {
      setExportStatus({ type: 'error', message: 'Please select at least one item to export.' });
      return;
    }
    setIsExporting(true);
    setExportStatus(null);
    try {
      const raw = await api.exportSettings(buildExportOptions());
      setExportedJsonPreview(raw);
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      setExportStatus({
        type: 'success',
        message: `Copied ${exportSelectedCount} selected item(s) as JSON to clipboard!`,
      });
    } catch (err: any) {
      setExportStatus({ type: 'error', message: err?.message || String(err) });
    } finally {
      setIsExporting(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    setImportStatus(null);

    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = typeof ev.target?.result === 'string' ? ev.target.result : '';
      setImportJsonText(content);
    };
    reader.onerror = () => {
      setImportStatus({ type: 'error', message: 'Failed to read selected JSON file.' });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const executeImport = async () => {
    setConfirmReplaceOpen(false);
    setIsImporting(true);
    setImportStatus(null);
    try {
      const result = await api.importSettings(importJsonText, buildImportOptions());
      setImportStatus({
        type: 'success',
        message: `Successfully imported ${result.vmsImported} VM(s), ${result.databasesImported} Database(s), and ${result.redisImported} Redis profile(s).`,
      });
      window.dispatchEvent(new CustomEvent('conx:settings-imported', { detail: result }));
      onImported?.(result);
    } catch (err: any) {
      setImportStatus({ type: 'error', message: err?.message || String(err) });
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportSubmit = async () => {
    if (!importJsonText.trim()) {
      setImportStatus({ type: 'error', message: 'Please select a JSON file or paste JSON content first.' });
      return;
    }
    if (!parsedImport.valid) {
      setImportStatus({ type: 'error', message: 'Invalid JSON syntax. Please check the JSON content.' });
      return;
    }
    if (importSelectedCount === 0) {
      setImportStatus({ type: 'error', message: 'Please select at least one item to import.' });
      return;
    }
    if (replaceExisting) {
      setConfirmReplaceOpen(true);
      return;
    }

    await executeImport();
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Export Card */}
      <div className="min-w-0 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg p-5 shadow-sm flex flex-col justify-between">
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-md bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                  Export Settings (JSON)
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Choose specific VMs, Database, and Redis profiles to export.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={loadExportCatalog}
              disabled={isLoadingExportItems}
              title="Refresh saved connections"
              className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingExportItems ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="mt-4">
            <SettingsItemPicker
              groups={exportGroups}
              selected={exportSelected}
              accent="blue"
              isLoading={isLoadingExportItems}
              emptyMessage="No saved VMs, Databases, or Redis profiles yet."
              onToggleItem={(cat, id) => toggleItemIn(setExportSelected, cat, id)}
              onToggleCategory={(cat, ids, all) =>
                toggleCategoryIn(setExportSelected, cat, ids, all)
              }
              onSelectAll={() => setExportSelected(selectionFromGroups(exportGroups))}
              onClearAll={() => setExportSelected(emptySelection())}
            />
          </div>

          {exportedJsonPreview && (
            <div className="mt-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                  JSON Preview
                </span>
                <button
                  type="button"
                  onClick={() => setExportedJsonPreview(null)}
                  className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                >
                  Hide
                </button>
              </div>
              <pre className="max-h-36 overflow-auto p-2.5 rounded bg-gray-900 text-gray-100 text-xs font-mono border border-gray-700">
                {exportedJsonPreview}
              </pre>
            </div>
          )}

          {exportStatus && (
            <div
              className={`mt-4 p-3 rounded-md text-xs flex items-start gap-2 border ${
                exportStatus.type === 'success'
                  ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800 text-green-800 dark:text-green-300'
                  : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              }`}
            >
              {exportStatus.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              )}
              <span className="break-all">{exportStatus.message}</span>
            </div>
          )}
        </div>

        <div className="mt-5 pt-4 border-t border-gray-100 dark:border-gray-700/60 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportFile}
            disabled={isExporting || exportSelectedCount === 0}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
          >
            <Download className="w-4 h-4" />
            {isExporting
              ? 'Exporting...'
              : `Export JSON File (${exportSelectedCount})`}
          </button>
          <button
            type="button"
            onClick={handlePreviewAndCopy}
            disabled={isExporting || exportSelectedCount === 0}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-sm font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors"
            title="Preview and Copy selected JSON to Clipboard"
          >
            {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Copied' : 'Copy JSON'}</span>
          </button>
        </div>
      </div>

      {/* Import Card */}
      <div className="min-w-0 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg p-5 shadow-sm flex flex-col justify-between">
        <div className="flex-1 flex flex-col">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-md bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                Import Settings (JSON)
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Load a backup file and pick the exact items to import.
              </p>
            </div>
          </div>

          {/* File Selector & JSON Paste */}
          <div className={`mt-4 flex flex-col ${parsedImport.empty || !parsedImport.valid ? 'flex-1' : ''}`}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 border border-gray-300 dark:border-gray-600 transition-colors"
              >
                <FileJson className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Choose JSON File...
              </button>
              {selectedFileName && (
                <span className="text-xs text-gray-600 dark:text-gray-300 font-mono truncate max-w-[200px]">
                  {selectedFileName}
                </span>
              )}
              {importJsonText && (
                <button
                  type="button"
                  onClick={() => {
                    setImportJsonText('');
                    setSelectedFileName(null);
                    setImportStatus(null);
                  }}
                  className="ml-auto text-xs text-gray-400 hover:text-red-500"
                  title="Clear loaded JSON"
                >
                  Clear
                </button>
              )}
            </div>

            <textarea
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              placeholder='Or paste settings JSON here ({"vms": [...], "databases": [...], "redis": [...]})'
              rows={parsedImport.empty || !parsedImport.valid ? 5 : 2}
              className={`mt-2.5 w-full rounded-md border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900/60 px-3 py-2 text-xs font-mono text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-emerald-500 resize-y ${
                parsedImport.empty || !parsedImport.valid ? 'flex-1 min-h-[140px]' : ''
              }`}
            />

            {!parsedImport.empty && !parsedImport.valid && (
              <p className="mt-1.5 text-xs text-red-500 font-medium">Invalid JSON syntax</p>
            )}
          </div>

          {/* Selective Import Item Picker */}
          {!parsedImport.empty && parsedImport.valid && (
            <div className="mt-3">
              <SettingsItemPicker
                groups={parsedImport.groups}
                selected={importSelected}
                accent="emerald"
                emptyMessage="No VMs, Databases, or Redis items found in this JSON."
                onToggleItem={(cat, id) => toggleItemIn(setImportSelected, cat, id)}
                onToggleCategory={(cat, ids, all) =>
                  toggleCategoryIn(setImportSelected, cat, ids, all)
                }
                onSelectAll={() =>
                  setImportSelected(selectionFromGroups(parsedImport.groups))
                }
                onClearAll={() => setImportSelected(emptySelection())}
              />
            </div>
          )}

          {/* Import Mode */}
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              Mode:
            </span>
            <label className="flex items-center gap-1.5 text-xs text-gray-700 dark:text-gray-300 cursor-pointer">
              <input
                type="radio"
                name="importMode"
                checked={!replaceExisting}
                onChange={() => setReplaceExisting(false)}
                className="text-emerald-600 focus:ring-emerald-500"
              />
              <span>Merge (Keep Existing)</span>
            </label>
            <label className="flex items-center gap-1.5 text-xs text-gray-700 dark:text-gray-300 cursor-pointer">
              <input
                type="radio"
                name="importMode"
                checked={replaceExisting}
                onChange={() => setReplaceExisting(true)}
                className="text-red-600 focus:ring-red-500"
              />
              <span className="text-amber-600 dark:text-amber-400">
                Replace Selected Categories
              </span>
            </label>
          </div>

          {importStatus && (
            <div
              className={`mt-4 p-3 rounded-md text-xs flex items-start gap-2 border ${
                importStatus.type === 'success'
                  ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800 text-green-800 dark:text-green-300'
                  : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              }`}
            >
              {importStatus.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              )}
              <span>{importStatus.message}</span>
            </div>
          )}
        </div>

        <div className="mt-5 pt-4 border-t border-gray-100 dark:border-gray-700/60">
          <button
            type="button"
            onClick={handleImportSubmit}
            disabled={
              isImporting ||
              !importJsonText.trim() ||
              !parsedImport.valid ||
              importSelectedCount === 0
            }
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors"
          >
            <Upload className="w-4 h-4" />
            {isImporting
              ? 'Importing...'
              : importSelectedCount > 0
              ? `Import Selected (${importSelectedCount})`
              : 'Import Settings JSON'}
          </button>
        </div>
      </div>

      <ConfirmDialog
        isOpen={confirmReplaceOpen}
        title="Replace Existing Connections"
        message="Replace mode will delete all existing connections in the categories that have selected items before importing. This action cannot be undone. Continue?"
        confirmLabel="Replace & Import"
        variant="danger"
        isBusy={isImporting}
        onConfirm={executeImport}
        onCancel={() => setConfirmReplaceOpen(false)}
      />
    </div>
  );
};

interface SettingsBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SettingsBackupModal: React.FC<SettingsBackupModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
      <div className="bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2.5">
            <FileJson className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">
              Import &amp; Export Settings (VM, Database &amp; Redis)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">
          <SettingsBackupPanel />
        </div>
      </div>
    </div>
  );
};
