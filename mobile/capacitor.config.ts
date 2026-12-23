import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = { appId: 'com.thepropervolume.karaoke', appName: 'KaraBooth', webDir: '../dist/mobile',
  server: { androidScheme: 'https' },
  // The mobile CSS owns safe-area padding. WKWebView fills the window behind it.
  ios: { contentInset: 'never', backgroundColor: '#090e18' }, plugins: {
    CapacitorHttp: { enabled: false },
    SystemBars: { style: 'DARK' },
    App: { disableBackButtonHandler: true },
    PushNotifications: { presentationOptions: [] },
    LocalNotifications: { smallIcon: 'ic_room_now_playing', iconColor: '#0EB7FF', presentationOptions: ['banner', 'list'] }
  } };
export default config;
