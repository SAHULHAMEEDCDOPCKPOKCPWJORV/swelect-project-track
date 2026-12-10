// Shared types for the complete application backup (server + Backup & Restore Management page).

export type BackupScope = 'full' | 'database' | 'project' | 'documents' | 'financial' | 'configuration';
export type BackupTrigger = 'manual' | 'daily' | 'weekly' | 'monthly' | 'pre-restore' | 'uploaded';
export type RestoreMode = 'complete' | 'project' | 'tables' | 'configuration' | 'documents';

export const SCOPES: { id: BackupScope; label: string; note: string; dateRange: boolean }[] = [
  { id: 'full', label: 'Full application backup', note: 'Every table, every file, configuration and reports', dateRange: false },
  { id: 'database', label: 'Database only', note: 'Every table as SQL, CSV and JSON', dateRange: true },
  { id: 'project', label: 'Project-wise', note: 'One project with all its records', dateRange: true },
  { id: 'documents', label: 'Documents & attachments only', note: 'Uploaded files with their folders', dateRange: false },
  { id: 'financial', label: 'Financial data', note: 'Contracts, purchase orders, invoices, payments', dateRange: true },
  { id: 'configuration', label: 'Configuration', note: 'Settings, roles & permissions, holiday calendars', dateRange: false },
];

export interface VerificationCheck { name: string; ok: boolean; detail: string }

export interface FullBackupSummary {
  format: 'swbk1';
  status: 'verified' | 'failed';
  scope: BackupScope;
  trigger: BackupTrigger;
  options: { projectId?: string; projectName?: string; from?: string; to?: string };
  tables: number;
  tablesWithRows: number;
  records: number;
  projects: number;
  documents: number;
  files: number;
  zipBytes: number;
  sha256: string;
  checks: VerificationCheck[];
  seconds: number;
  restorable: RestoreMode[];
  tableNames?: string[];
}

export interface FullBackupMeta {
  id: string;
  createdAt: string;
  createdBy: string;
  kind: string;
  sizeBytes: number;
  summary: FullBackupSummary;
}

export interface BackupJob {
  id: string;
  kind: 'backup' | 'restore';
  status: 'running' | 'done' | 'failed';
  pct: number;
  stage: string;
  startedAt: string;
  by: string;
  backupId?: string;
  error?: string;
}

export interface BackupSchedule {
  daily: boolean;
  weekly: boolean;
  monthly: boolean;
  weekday: number; // 0 = Sunday
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  keepManual: number;
}
export const DEFAULT_SCHEDULE: BackupSchedule = { daily: true, weekly: true, monthly: true, weekday: 0, keepDaily: 7, keepWeekly: 4, keepMonthly: 6, keepManual: 10 };

export interface BackupDashboard {
  live: { tables: number; records: number; projects: number; files: number; fileBytes: number; databaseBytes: number; at: string };
  backups: FullBackupMeta[];
  totalBackupBytes: number;
  lastSuccess: FullBackupMeta | null;
  job: BackupJob | null;
  schedule: BackupSchedule;
  keyConfigured: boolean;
  available: boolean;
  projects: { id: string; name: string; code: string }[];
}

export interface RestoreTablePreview {
  table: string;
  mode: 'replace' | 'project' | 'upsert' | 'insert_missing' | 'skip';
  backupRows: number;
  liveRows: number;
  willAdd: number;
  willUpdate: number;
  willDelete: number;
  unchanged: number;
  note?: string;
}

export interface RestorePreview {
  backupId: string;
  backupAt: string;
  mode: RestoreMode;
  ok: boolean;
  checks: VerificationCheck[];
  tables: RestoreTablePreview[];
  documents: { inBackup: number; willUpload: number; alreadyThere: number };
  warnings: string[];
  totals: { add: number; update: number; delete: number };
}
