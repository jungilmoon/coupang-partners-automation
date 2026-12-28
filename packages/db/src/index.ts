// @repo/db: Drizzle schema, client, labels.
export * as schema from "./schema";
export * from "./schema";
export * from "./labels";
export { connectionOptions, createDb, type Db } from "./client";
export {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
  SettingsValidationError,
  getAutomation,
  setAutomation,
  setAllAutoUpload,
  uploadAutomationState,
  UPLOAD_AUTOMATION_KEYS,
  type Automation,
  getSettings,
  updateSettings,
  type Settings,
  getVideoStyleSetting,
  setVideoStyleSetting,
  type VideoStyleSetting,
} from "./settings";
export { findAdminByEmail, markAdminMfa, upsertAdmin } from "./admins";
