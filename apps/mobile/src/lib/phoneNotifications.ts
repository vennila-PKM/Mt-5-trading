import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { DEFAULT_PHONE_PREFS, loadPhonePrefs, savePhonePrefs, type PhoneNotificationPrefs } from '@/gateway/storage';
import type { AppNotification } from '@/gateway/types';

/**
 * Shows gateway notifications as phone notifications. They are local notifications raised by
 * the app when the gateway's stream delivers them, so they appear while the app is running
 * (in front, or in the background until the system stops it). Notifications while the app is
 * closed would need remote push, which is not set up (see docs/limitations.md).
 */

const CHANNEL_ID = 'trading';

let prefs: PhoneNotificationPrefs = DEFAULT_PHONE_PREFS;
let granted = false;
/** Whether the app's own Android channel exists; otherwise the system default channel is used. */
let channelReady = false;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    // On Android, no sound also means no drop-down banner.
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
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

/** Load saved preferences and the current permission (without asking). */
export async function initPhoneNotifications(): Promise<void> {
  prefs = await loadPhonePrefs();
  await ensureChannel();
  granted = (await Notifications.getPermissionsAsync()).granted;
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
