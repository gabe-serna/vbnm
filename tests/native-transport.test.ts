import { beforeEach, describe, expect, it, vi } from 'vitest';

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock('expo', () => ({ requireOptionalNativeModule: lookup }));

beforeEach(() => {
  vi.resetModules();
  lookup.mockReset();
});

describe('native LAN availability', () => {
  it('can load and clean up safely when Expo Go has no native module', async () => {
    lookup.mockReturnValue(null);
    const { NativeTransport } = await import('../src/transport/NativeTransport');

    expect(lookup).toHaveBeenCalledWith('LanTransport');
    expect(NativeTransport.isAvailable()).toBe(false);
    await expect(new NativeTransport().close()).resolves.toBeUndefined();
  });

  it('still starts and stops native discovery when the module is installed', async () => {
    const subscription = { remove: vi.fn() };
    const native = {
      addListener: vi.fn(() => subscription),
      startBrowsing: vi.fn(),
      stopBrowsing: vi.fn(),
      disconnect: vi.fn(),
      stopHosting: vi.fn(),
    };
    lookup.mockReturnValue(native);
    const { NativeTransport } = await import('../src/transport/NativeTransport');
    const transport = new NativeTransport();

    expect(NativeTransport.isAvailable()).toBe(true);
    transport.startDiscovery();
    expect(native.startBrowsing).toHaveBeenCalledOnce();
    await transport.close();
    expect(native.stopBrowsing).toHaveBeenCalledOnce();
    expect(subscription.remove).toHaveBeenCalledTimes(native.addListener.mock.calls.length);
  });
});
