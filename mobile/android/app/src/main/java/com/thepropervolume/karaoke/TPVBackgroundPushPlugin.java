package com.thepropervolume.karaoke;

import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Detect generated Firebase application resources without starting enrollment. */
@CapacitorPlugin(name = "TPVBackgroundPush")
public class TPVBackgroundPushPlugin extends Plugin {
    @PluginMethod
    public void status(PluginCall call) {
        Context context = getContext();
        JSObject result = new JSObject();
        result.put("configured", hasResource(context, "google_app_id") && hasResource(context, "gcm_defaultSenderId"));
        call.resolve(result);
    }

    private static boolean hasResource(Context context, String name) {
        int id = context.getResources().getIdentifier(name, "string", context.getPackageName());
        return id != 0 && !context.getString(id).trim().isEmpty();
    }
}
