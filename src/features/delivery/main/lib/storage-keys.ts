export const LAST_CLIENT_ERROR_KEY = 'panda_last_client_error';
export const USAGE_LOG_KEY = 'panda_usage_logs_v1';
export const STATS_COLLAPSE_STATE_KEY = 'statsCollapseState';

export const DATA_KEY = 'panda_data_v28';
export const LEGACY_DATA_KEY = 'panda_data_v27';
export const LEGACY_OLDER_DATA_KEY = 'panda_data_v26';
export const LEGACY_OLDEST_DATA_KEY = 'panda_data_v25';
export const LEGACY_ANCIENT_DATA_KEY = 'panda_data_v24';
export const LEGACY_ARCHIVE_DATA_KEY = 'panda_data_v23';
export const LEGACY_OLDER_ARCHIVE_DATA_KEY = 'panda_data_v22';

/**
 * 舊版備份 key（新到舊）。
 * 訊息範本若在目前資料（DATA_KEY）找不到欄位，會依序往回找這些 key，
 * 避免使用者升級時把舊 APK 留下的自訂範本弄丟。
 */
export const LEGACY_AGE_KEYS = [
  LEGACY_DATA_KEY,
  LEGACY_OLDER_DATA_KEY,
  LEGACY_OLDEST_DATA_KEY,
  LEGACY_ANCIENT_DATA_KEY,
  LEGACY_ARCHIVE_DATA_KEY,
  LEGACY_OLDER_ARCHIVE_DATA_KEY,
] as const;

export const RUN_SNAPSHOT_KEY = 'panda_active_run_v11';
export const RUN_SNAPSHOT_BACKUP_KEY = 'panda_active_run_v11_backup';
export const RUN_SNAPSHOT_MAX_AGE_MS = 36 * 60 * 60 * 1000;