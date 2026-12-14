import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { errorMessage, type GatewayClient } from '@/gateway/client';
import { DEFAULT_PHONE_PREFS, loadPhonePrefs, savePhonePrefs, type PhoneNotificationPrefs } from '@/gateway/storage';
import type { AppNotification, PushKinds, PushTicket } from '@/gateway/types';

/**
 * Gateway notifications on the phone, two ways:
 * - local: the app raises them when its live stream delivers them, so they appear while the app
 *   runs (in front, or in the background until the system stops it);
 * - remote push: the phone registers an Expo push token with the gateway, which sends every
 *   notification through Expo's push service, so it arrives even when the app is closed. This
 *   needs an EAS-built app linked to an Expo project; Expo Go cannot receive remote push.
 * With remote push on, the app in front shows the local copy and hides the remote one, and in the
 * background it leaves the phone to the remote one, so nothing appears twice.
 */

const CHANNEL_ID = 'trading';

let prefs: PhoneNotificationPrefs = DEFAULT_PHONE_PREFS;
let granted = false;
/** Whether the app's own Android channel exists; otherwise the system default channel is used. */
let channelReady = false;

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    // Called only while the app is in front, where the local copy has already been shown. A test
    // push has no local copy (it is sent while the app is open), so it is always shown.
    const trigger = notification.request.trigger;
    const fromPush = !!trigger && 'type' in trigger && trigger.type === 'push';
    const isTest = notification.request.content.data?.kind === 'test';
    const duplicate = fromPush && remote.state === 'on' && !isTest;
    return {
      shouldShowBanner: !duplicate,
      shouldShowList: !duplicate,
      // On Android, no sound also means no drop-down banner.
      shouldPlaySound: !duplicate,
      shouldSetBadge: false,
    };
  },
});

async function ensureChannel(): Promise<void> {
  // Android 13+ only offers the permission prompt once a channel exists.
  if (Platform.OS !== 'android' || channelReady) return;
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Price alerts and trades',
      importance: AndroidImportance.HIGH,
    });
    channelReady = true;
  } catch {
    // Expo Go's own channel manager rejects this call (a NullPointerException in its native
    // code, seen with SDK 58); notifications then go through the default channel instead.
  }
}

let initialized: Promise<void> | null = null;

/** Load saved preferences and the current permission (without asking). Runs once. */
export function initPhoneNotifications(): Promise<void> {
  initialized ??= (async () => {
    prefs = await loadPhonePrefs();
    await ensureChannel();
    granted = (await Notifications.getPermissionsAsync()).granted;
  })();
  return initialized;
}

export function getPhonePrefs(): PhoneNotificationPrefs {
  return prefs;
}

export function phonePermissionGranted(): boolean {
  return granted;
}

/** Ask the system for permission to show notifications. Returns whether it was given. */
export async function requestPhonePermission(): Promise<boolean> {
  await ensureChannel();
  granted = (await Notifications.requestPermissionsAsync()).granted;
  return granted;
}

export async function setPhonePrefs(next: PhoneNotificationPrefs): Promise<void> {
  prefs = next;
  await savePhonePrefs(next);
  await syncRemotePush();
}

function wanted(item: AppNotification): boolean {
  if (!prefs.enabled || !granted) return false;
  switch (item.kind) {
    case 'price_alert':
      return prefs.priceAlerts;
    case 'deal':
      return prefs.trades;
    case 'order':
      return prefs.orders;
    case 'balance':
      return prefs.balance;
    default:
      return false;
  }
}

/** Show a gateway notification on the phone, if the user wants this kind. */
export async function presentOnPhone(item: AppNotification): Promise<void> {
  if (!wanted(item)) return;
  // In the background the remote push brings the same notification.
  if (remote.state === 'on' && AppState.currentState !== 'active') return;
  await Notifications.scheduleNotificationAsync({
    content: {
      title: item.title,
      body: item.body,
      data: { notificationId: item.id, kind: item.kind, symbol: item.symbol ?? null },
    },
    // Delivered immediately; on Android through the app's channel.
    trigger: channelReady ? { channelId: CHANNEL_ID } : null,
  });
}

// -- remote push --------------------------------------------------------------------------------

export type RemotePushState =
  | { state: 'unavailable'; reason: string }
  | { state: 'off' }
  | { state: 'no-permission' }
  | { state: 'registering' }
  | { state: 'on'; token: string }
  | { state: 'error'; reason: string };

let remote: RemotePushState = { state: 'off' };
let gateway: GatewayClient | null = null;
let pushToken: string | null = null;
let syncing: Promise<void> = Promise.resolve();
const remoteListeners = new Set<() => void>();

function setRemote(next: RemotePushState): void {
  remote = next;
  remoteListeners.forEach((l) => l());
}

function projectId(): string | undefined {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/** Why this build of the app cannot receive remote push, or null when it can. */
export function remotePushUnavailableReason(): string | null {
  if (Platform.OS === 'web') return 'Remote notifications are not available in a browser.';
  if (isRunningInExpoGo()) {
    return 'Expo Go cannot receive remote notifications. They need the app built with EAS (a development or store build).';
  }
  if (!projectId()) return 'This build of the app is not linked to an Expo project (no EAS project ID), so it cannot get a push token.';
  return null;
}

function pushKinds(p: PhoneNotificationPrefs): PushKinds {
  return { priceAlerts: p.priceAlerts, trades: p.trades, orders: p.orders, balance: p.balance };
}

/**
 * Bring the gateway's registration of this phone in line with the settings: registered with the
 * chosen kinds while phone notifications are on, removed when they are off. Calls run one at a time.
 */
export function syncRemotePush(): Promise<void> {
  syncing = syncing.then(doSync, doSync);
  return syncing;
}

async function doSync(): Promise<void> {
  await initPhoneNotifications().catch(() => undefined);
  const reason = remotePushUnavailableReason();
  if (reason) return setRemote({ state: 'unavailable', reason });
  const client = gateway;
  if (!client) return setRemote({ state: 'off' });
  if (!prefs.enabled) {
    if (pushToken) await client.removePushDevice(pushToken).catch(() => undefined);
    return setRemote({ state: 'off' });
  }
  if (!granted) return setRemote({ state: 'no-permission' });
  setRemote({ state: 'registering' });
  try {
    await ensureChannel();
    pushToken ??= (await Notifications.getExpoPushTokenAsync({ projectId: projectId() })).data;
    await client.registerPushDevice(pushToken, pushKinds(prefs));
    setRemote({ state: 'on', token: pushToken });
  } catch (err) {
    setRemote({ state: 'error', reason: errorMessage(err) });
  }
}

/** The gateway the phone registers with; null when none is configured. */
export function attachPushGateway(client: GatewayClient | null): Promise<void> {
  gateway = client;
  return syncRemotePush();
}

/** Before switching gateways: take this phone off the current one (best effort). */
export async function detachPushGateway(): Promise<void> {
  const client = gateway;
  gateway = null;
  if (client && pushToken) await client.removePushDevice(pushToken).catch(() => undefined);
  setRemote({ state: 'off' });
}

/** Ask the gateway to push a test message to this phone. */
export async function sendTestPush(): Promise<PushTicket> {
  if (remote.state !== 'on' || !gateway) throw new Error('Remote notifications are not on for this phone.');
  return gateway.testPush(remote.token);
}

export function useRemotePush(): RemotePushState {
  return useSyncExternalStore(
    (l) => {
      remoteListeners.add(l);
      return () => remoteListeners.delete(l);
    },
    () => remote,
    () => remote,
  );
}
