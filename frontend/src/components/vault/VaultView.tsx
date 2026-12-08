import React, { useState } from 'react';
import { Trash2, CheckCircle2, AlertCircle } from 'lucide-react';
import { api } from '../../api/client';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { SettingsBackupPanel } from './SettingsBackupPanel';

export const VaultView: React.FC = () => {
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetStatus, setResetStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const handleConfirmResetAll = async () => {
    setIsResetting(true);
    setResetError(null);
    setResetStatus(null);
    try {
      await api.resetAllData();
      setConfirmResetOpen(false);
      setResetStatus({
        type: 'success',
        message: 'All saved VMs, database connections, Redis profiles, credentials, and history have been deleted.',
      });
      window.dispatchEvent(new CustomEvent('conx:data-reset'));
    } catch (err: any) {
      setResetError(err?.message || String(err) || 'Failed to reset data');
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="w-full space-y-6 pb-4">
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg p-6 shadow-sm">
        <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
          <svg className="w-6 h-6 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
          Security & Credential Vault
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Local cryptographic storage using Go standard <code className="font-mono text-blue-600 dark:text-blue-400">crypto/aes</code> (AES-256-GCM).
        </p>

        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-md bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 text-sm text-green-800 dark:text-green-300">
            <p className="font-semibold">Encryption Engine: AES-256-GCM with Random 12-byte Nonce</p>
            <p className="mt-1 text-xs opacity-90">
              All VM passwords, SSH private keys, database, and Redis credentials are encrypted at rest inside local SQLite WAL database.
            </p>
          </div>

          <div className="p-4 rounded-md bg-gray-50 dark:bg-gray-700/50 border border-gray-200 dark:border-gray-700 text-sm min-w-0">
            <p className="font-semibold text-gray-800 dark:text-gray-200">Storage Location</p>
            <p className="mt-1 text-xs font-mono text-gray-600 dark:text-gray-300 break-all">
              ~/Library/Application Support/conx/conx.db
            </p>
          </div>
        </div>
      </div>

      {/* Settings Backup & Restore (Import / Export JSON) */}
      <SettingsBackupPanel />

      {/* Danger Zone: Reset All Data */}
      <div className="bg-red-50/60 dark:bg-red-950/20 border border-red-200 dark:border-red-900/60 rounded-lg p-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 flex-shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-red-800 dark:text-red-300">
                Reset All Data
              </h3>
              <p className="text-xs text-red-700/80 dark:text-red-300/75 mt-0.5">
                Permanently delete all saved VMs, Database connections, Redis profiles, encrypted credentials, query &amp; command history, and close active SSH sessions.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setResetError(null);
              setConfirmResetOpen(true);
            }}
            disabled={isResetting}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white transition-colors flex-shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Reset All Data</span>
          </button>
        </div>

        {resetStatus && (
          <div
            className={`mt-4 p-3 rounded-md text-xs flex items-start gap-2 border ${
              resetStatus.type === 'success'
                ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800 text-green-800 dark:text-green-300'
                : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
            }`}
          >
            {resetStatus.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            )}
            <span>{resetStatus.message}</span>
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={confirmResetOpen}
        title="Reset All Data"
        message="Are you sure you want to delete ALL saved data? This will permanently erase every VM, Database connection, Redis connection, stored credential, saved query, and command history, and close active SSH sessions. This action cannot be undone."
        confirmLabel="Delete Everything"
        variant="danger"
        isBusy={isResetting}
        error={resetError}
        onConfirm={handleConfirmResetAll}
        onCancel={() => {
          setConfirmResetOpen(false);
          setResetError(null);
        }}
      />
    </div>
  );
};
