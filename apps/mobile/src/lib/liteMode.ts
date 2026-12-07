interface ExpoConstantsModule {
  readonly default?: {
    readonly expoConfig?: {
      readonly extra?: {
        readonly liteBuild?: unknown;
      };
    };
  };
  readonly expoConfig?: {
    readonly extra?: {
      readonly liteBuild?: unknown;
    };
  };
}

/** True when built as the streamlined AgentDock iPhone client (Option A). */
export function isMobileLiteBuild(): boolean {
  // Pure Node/Vitest suites run without React Native globals unless expo-constants is mocked.
  if (typeof __DEV__ === "undefined") {
    return false;
  }
  try {
    const mod = require("expo-constants") as ExpoConstantsModule;
    const constants = mod.default ?? mod;
    return constants.expoConfig?.extra?.liteBuild === true;
  } catch {
    return false;
  }
}
