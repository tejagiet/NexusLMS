import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'edu.giet.nexuslms',
  appName: 'NEXUS LMS',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false
  },
  plugins: {
    CapacitorHttp: {
      enabled: true
    },
    SystemBars: {
      insetsHandling: 'css',
      style: 'LIGHT'
    }
  },
  android: {
    allowMixedContent: false
  }
};

export default config;
