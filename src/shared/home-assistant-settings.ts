export type HomeAssistantMqttSettings = {
  enabled: boolean;
  brokerHost: string;
  brokerPort: number;
  useTls: boolean;
  username: string;
  displayName: string;
  allowControl: boolean;
  allowBumperControl: boolean;
};

export type HomeAssistantMqttSettingsInput = HomeAssistantMqttSettings & {
  // Omitted preserves a credential for the same broker and user. Null clears it.
  password?: string | null;
};

export type HomeAssistantMqttPublicSettings = HomeAssistantMqttSettings & {
  deviceId: string;
  hasPassword: boolean;
};

export type HomeAssistantMqttStatus = {
  settings: HomeAssistantMqttPublicSettings;
  connection: {
    state: 'disabled' | 'connecting' | 'connected' | 'error';
    message?: string;
  };
};
