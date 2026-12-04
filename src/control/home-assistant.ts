import { readHomeAssistantDiscovery } from './discovery';
import { ControlError, type ControlInstance } from './protocol';

type ConfiguredBridge = { deviceId: string; endpoint: string };
export type ControlHomeAssistantStatus =
  | { configured: false }
  | ({ configured: true; token?: string } & ConfiguredBridge);

const deviceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && deviceIdPattern.test(value);
}

function isToken(value: unknown): value is string {
  return typeof value === 'string' && value.length === 43 && tokenPattern.test(value);
}

function isEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 256 || /[\x00-\x20\x7f\\%]/.test(value)) return false;
  if (!/^https?:\/\/[^/?#@]+\/?$/.test(value)) return false;
  if (value.startsWith('http:') && !/^http:\/\/127\.0\.0\.1(?::[0-9]{1,5})?\/?$/.test(value)) return false;
  try {
    const endpoint = new URL(value);
    return endpoint.port !== '0';
  } catch {
    return false;
  }
}

export async function readControlHomeAssistant(
  profileDirectory: string,
  includeToken: boolean,
  signal: AbortSignal,
): Promise<ControlHomeAssistantStatus> {
  signal.throwIfAborted();
  const entry = await readHomeAssistantDiscovery(profileDirectory);
  signal.throwIfAborted();
  if (entry === undefined) return { configured: false };
  if (!record(entry) || Object.keys(entry).sort().join(',') !== 'device_id,endpoint,token' ||
      !isDeviceId(entry.device_id) || !isEndpoint(entry.endpoint) || !isToken(entry.token)) {
    throw new ControlError('unsafe-discovery', 'The private Home Assistant bridge registration is invalid.');
  }
  return {
    configured: true,
    deviceId: entry.device_id,
    endpoint: entry.endpoint,
    ...(includeToken ? { token: entry.token } : {}),
  };
}

export function parseControlHomeAssistantStatus(value: unknown, includeToken: boolean): ControlHomeAssistantStatus {
  if (record(value)) {
    const keys = Object.keys(value).sort().join(',');
    if (value.configured === false && keys === 'configured') return { configured: false };
    const { configured, deviceId, endpoint, token } = value;
    if (configured === true && isDeviceId(deviceId) && isEndpoint(endpoint)) {
      if (includeToken && keys === 'configured,deviceId,endpoint,token' && isToken(token)) {
        return { configured, deviceId, endpoint, token };
      }
      if (!includeToken && keys === 'configured,deviceId,endpoint') return { configured, deviceId, endpoint };
    }
  }
  throw new ControlError('invalid-response', 'The host returned invalid Home Assistant bridge settings.');
}

/** Intentional credential export for a single validated owner-only route. */
export function controlHomeAssistantTokenJson(instance: ControlInstance, result: unknown, maximumBytes: number): string {
  const { pid, instanceId, profileId } = instance;
  const body = JSON.stringify({
    ok: true,
    instance: { pid, instanceId, profileId },
    result: parseControlHomeAssistantStatus(result, true),
  });
  if (Buffer.byteLength(body) > maximumBytes) {
    throw new ControlError('response-too-large', 'The authorized snapshot exceeds the control API limit.');
  }
  return body;
}
