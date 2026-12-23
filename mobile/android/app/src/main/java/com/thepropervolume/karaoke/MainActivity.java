package com.thepropervolume.karaoke;

import android.os.Bundle;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(TPVRoomDiscoveryPlugin.class);
        registerPlugin(TPVLiveActivityPlugin.class);
        registerPlugin(TPVBackgroundPushPlugin.class);
        registerPlugin(TPVSpotifyArtistsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
