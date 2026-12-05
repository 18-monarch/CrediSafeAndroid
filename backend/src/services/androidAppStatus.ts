export const ANDROID_DISTRIBUTION_CHANNELS = [
  'development',
  'website-beta',
  'play-store',
  'other',
] as const;

export type AndroidDistributionChannel = typeof ANDROID_DISTRIBUTION_CHANNELS[number];

export interface AndroidAppStatusInput {
  appVersion: string;
  versionCode: number;
  distributionChannel: AndroidDistributionChannel;
}

export function normalizeAndroidAppStatus(value: unknown): AndroidAppStatusInput | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  const appVersion = typeof input.appVersion === 'string' ? input.appVersion.trim() : '';
  const versionCode = input.versionCode;
  const distributionChannel = input.distributionChannel;

  if (
    appVersion.length < 1 ||
    appVersion.length > 80 ||
    !/^[A-Za-z0-9][A-Za-z0-9.+_-]*$/.test(appVersion) ||
    typeof versionCode !== 'number' ||
    !Number.isSafeInteger(versionCode) ||
    versionCode < 1 ||
    versionCode > 2_000_000_000 ||
    typeof distributionChannel !== 'string' ||
    !ANDROID_DISTRIBUTION_CHANNELS.includes(distributionChannel as AndroidDistributionChannel)
  ) {
    return null;
  }

  return {
    appVersion,
    versionCode,
    distributionChannel: distributionChannel as AndroidDistributionChannel,
  };
}
