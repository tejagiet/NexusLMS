import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'edu.giet.nexuslms',
  appName: 'NEXUS LMS',
  webDir: 'dist',
  server: {
    androidScheme: 'http',
    cleartext: true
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
    allowMixedContent: true
  }
};

export default config;
