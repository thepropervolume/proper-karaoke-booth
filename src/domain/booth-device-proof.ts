/** A challenge can authorize one operation for one saved device. */
export const boothDeviceMessage = (purpose: 'restore' | 'forget', challenge: string): string =>
  'tpv-booth-account-device-v1:' + purpose + ':' + challenge;
