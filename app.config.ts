import type { ExpoConfig } from 'expo/config';
import { light } from './src/theme/tokens.ts';

const splash = {
  image: './assets/images/splash-icon.png',
  resizeMode: 'contain',
  backgroundColor: light.paper,
} as const;

export default {
  name: '剁手审批局',
  slug: 'veto-bureau',
  scheme: 'vetobureau',
  version: '2.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  splash,
  backgroundColor: light.paper,
  ios: { config: { usesNonExemptEncryption: false } },
  android: {
    package: 'app.vetobureau.mobile',
    versionCode: 3,
    adaptiveIcon: {
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundColor: light.paper,
    },
    softwareKeyboardLayoutMode: 'resize',
    allowBackup: false,
    permissions: ['android.permission.INTERNET'],
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.CAMERA',
      'android.permission.RECORD_AUDIO',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
      'android.permission.ACCESS_MEDIA_LOCATION',
      'android.permission.READ_EXTERNAL_STORAGE',
    ],
  },
  plugins: [
    'expo-secure-store',
    ['expo-splash-screen', { ...splash, imageWidth: 240 }],
    ['expo-router', { sitemap: false }],
    ['expo-audio', { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false }],
    ['expo-image-picker', { microphonePermission: false, cameraPermission: false }],
    ['expo-media-library', { granularPermissions: [], isAccessMediaLocationEnabled: false }],
  ],
} satisfies ExpoConfig & { splash: typeof splash };
