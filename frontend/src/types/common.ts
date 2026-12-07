export type NavigationTab = 'vms' | 'terminal' | 'database' | 'redis' | 'vault';
export type MainPanel = 'results' | 'history';

export interface SettingsExportOptions {
  includeVMs: boolean;
  includeDatabases: boolean;
  includeRedis: boolean;
  vmIds?: string[];
  databaseIds?: string[];
  redisIds?: string[];
}

export interface SettingsImportOptions {
  includeVMs: boolean;
  includeDatabases: boolean;
  includeRedis: boolean;
  replaceExisting: boolean;
  vmIds?: string[];
  databaseIds?: string[];
  redisIds?: string[];
}

export interface SettingsImportResult {
  vmsImported: number;
  databasesImported: number;
  redisImported: number;
}

