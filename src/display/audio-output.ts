type Device = { kind: string; deviceId: string; groupId?: string; label?: string };
type Player = { muted: boolean; pause(): void; setSinkId?: (id: string) => Promise<void> };

export type AudioRoute = 'selected' | 'system' | 'fallback';
export const isSystemOutput = (id: string) => !id || id === 'default';
const isOutput = (device: Device) => device.kind === 'audiooutput';

export function describeAudioOutputs(devices: readonly Device[]) {
  const outputs = devices.filter(isOutput);
  // Chromium reports a synthetic default endpoint first. Its physical group
  // or label can change even though its device ID remains "default".
  const system = outputs.find(device => device.deviceId === 'default') ?? outputs[0];
  return {
    system: system && JSON.stringify([system.deviceId, system.groupId, system.label]),
    ids: new Set(outputs.map(device => device.deviceId)),
  };
}

/** Mute before routing and only unmute the current player after routing succeeds. */
export class AudioOutputRouter {
  private revision = 0;
  // setSinkId can finish out of order. Never let an older call finish after a
  // newer one and silently move an already-playing song to the wrong device.
  private routing: Promise<void> = Promise.resolve();
  constructor(private readonly list: () => Promise<readonly Device[]>) {}

  async prepare(player: Player, outputId: string, stillCurrent: () => boolean): Promise<boolean> {
    return !!await this.route(player, outputId, stillCurrent, () => true, false);
  }

  async follow(player: Player, outputId: string, stillCurrent: () => boolean, shouldUnmute = () => true): Promise<AudioRoute | null> {
    return this.route(player, outputId, stillCurrent, shouldUnmute, true);
  }

  private async route(player: Player, outputId: string, stillCurrent: () => boolean, shouldUnmute: () => boolean,
    allowFallback: boolean): Promise<AudioRoute | null> {
    const revision = ++this.revision;
    player.muted = true;
    const preferred = isSystemOutput(outputId) ? '' : outputId;
    let selected = preferred;
    if (preferred) {
      const devices = await this.list().catch(error => {
        if (!allowFallback) throw error;
        return null; // A failed enumeration alone does not prove the sink failed.
      });
      if (devices && !devices.some(device => isOutput(device) && device.deviceId === preferred)) {
        if (!allowFallback) throw new Error('The selected audio output is unavailable. Choose an output in Preferences.');
        selected = '';
      }
    }
    const current = () => revision === this.revision && stillCurrent();
    const select = async (id: string) => {
      if (player.setSinkId) await player.setSinkId(id);
      else if (id) throw new Error('This platform cannot select an audio output.');
    };
    const route = this.routing.then(async () => {
      if (!current()) return null;
      try { await select(selected); }
      catch (error) {
        if (!allowFallback || !selected) throw error;
        if (!current()) return null;
        selected = '';
        await select(selected);
      }
      if (!current()) return null;
      if (shouldUnmute()) player.muted = false;
      return selected ? 'selected' as const : preferred ? 'fallback' as const : 'system' as const;
    });
    // A failed selection must not block later attempts or recovery.
    this.routing = route.then(() => undefined, () => undefined);
    return route;
  }

  /** Stop or a confirmed route failure fences asynchronous unmuting. */
  invalidate(player: Player): void {
    ++this.revision;
    player.muted = true;
    player.pause();
  }
}
