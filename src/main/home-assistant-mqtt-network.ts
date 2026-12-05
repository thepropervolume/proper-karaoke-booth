import { lookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const localAddresses = new BlockList();
localAddresses.addSubnet('10.0.0.0', 8);
localAddresses.addSubnet('127.0.0.0', 8);
localAddresses.addSubnet('169.254.0.0', 16);
localAddresses.addSubnet('172.16.0.0', 12);
localAddresses.addSubnet('192.168.0.0', 16);
localAddresses.addAddress('::1', 'ipv6');
localAddresses.addSubnet('fc00::', 7, 'ipv6');

export const LOCAL_MQTT_ADDRESS_REQUIRED =
  'MQTT without TLS needs a private local address. Check the broker hostname or IP address.';

export class LocalMqttAddressError extends Error {
  readonly code = 'MQTT_LOCAL_ADDRESS_REQUIRED';

  constructor() {
    super(LOCAL_MQTT_ADDRESS_REQUIRED);
  }
}

export function isLocalMqttAddress(address: string): boolean {
  const family = isIP(address);
  return family !== 0 && localAddresses.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

type ResolveAddresses = (hostname: string, callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;

/** Supply the socket with checked addresses so a second lookup cannot change the destination. */
export function createLocalMqttLookup(resolve: ResolveAddresses = (name, callback) => lookup(name, { all: true }, callback)): LookupFunction {
  return (name, options, callback) => {
    resolve(name, (error, addresses) => {
      if (error) return callback(error, '');
      const allowed = addresses.filter(({ address, family }) =>
        (family === 4 || family === 6) && isIP(address) === family && isLocalMqttAddress(address) &&
        (!options.family || options.family === family ||
          (options.family === 'IPv4' && family === 4) || (options.family === 'IPv6' && family === 6)));
      if (!allowed.length) return callback(new LocalMqttAddressError(), '');
      if (options.all) callback(null, allowed);
      else callback(null, allowed[0].address, allowed[0].family);
    });
  };
}
