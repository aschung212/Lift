/**
 * Cross-tab data synchronization via BroadcastChannel.
 *
 * When a store persists to localStorage in one tab, it broadcasts a message
 * so other tabs can reload that store's state without waiting for a manual
 * refresh or Supabase round-trip.
 *
 * Also propagates sync status, and which writes are queued, so that two tabs
 * never both send the same row.
 */

import { logWarn } from './logger'

// ---- Message types ----

export type SyncStatus = 'synced' | 'syncing' | 'error' | 'offline'

/** A write a tab is about to send: what it writes, and which write it is. */
export type QueuedWrite = readonly [key: string, writeId: string]

export type CrossTabMessage =
  | { type: 'store-update'; store: StoreKey; timestamp: number }
  | { type: 'sync-status'; status: SyncStatus; timestamp: number }
  | { type: 'writes-queued'; writes: QueuedWrite[] }

/**
 * Single source of truth for the set of persisted Pinia stores.
 *
 * The `StoreKey` union, the cross-tab broadcast, and App.vue's reload map are
 * all driven from this one array so adding a store can't silently desync the
 * channel (LIFT-819). App.vue's `Record<StoreKey, …>` reload map then fails to
 * compile until the new store is wired in.
 */
export const STORE_KEYS = ['workout', 'bodyweight', 'preferences', 'progression'] as const

export type StoreKey = (typeof STORE_KEYS)[number]

// ---- Singleton channel ----

const CHANNEL_NAME = 'lift-sync'
let _channel: BroadcastChannel | null = null

function getChannel(): BroadcastChannel | null {
  if (_channel) return _channel
  if (typeof BroadcastChannel === 'undefined') return null
  try {
    _channel = new BroadcastChannel(CHANNEL_NAME)
  } catch {
    // BroadcastChannel unavailable (e.g. some Capacitor WebViews)
    logWarn('BroadcastChannel unavailable — cross-tab sync disabled')
  }
  return _channel
}

// ---- Broadcasting ----

/** Notify other tabs that a store was updated in localStorage. */
export function broadcastStoreUpdate(store: StoreKey): void {
  getChannel()?.postMessage({
    type: 'store-update',
    store,
    timestamp: Date.now(),
  } satisfies CrossTabMessage)
}

/** Notify other tabs of a sync status change. */
export function broadcastSyncStatus(status: SyncStatus): void {
  getChannel()?.postMessage({
    type: 'sync-status',
    status,
    timestamp: Date.now(),
  } satisfies CrossTabMessage)
}

/** Tell other tabs this one will send these writes, so they drop older ones of the same rows. */
export function broadcastQueuedWrites(writes: QueuedWrite[]): void {
  getChannel()?.postMessage({ type: 'writes-queued', writes } satisfies CrossTabMessage)
}

// ---- Listening ----

export type CrossTabHandler = (msg: CrossTabMessage) => void

/**
 * Register a listener for messages from other tabs.
 * Returns an unsubscribe function.
 */
export function onCrossTabMessage(handler: CrossTabHandler): () => void {
  const ch = getChannel()
  if (!ch) return () => {}

  const listener = (event: MessageEvent) => {
    const data = event.data as CrossTabMessage
    if (data && typeof data.type === 'string') {
      handler(data)
    }
  }
  ch.addEventListener('message', listener)
  return () => ch.removeEventListener('message', listener)
}

// ---- Cleanup (for tests) ----

export function _resetChannel(): void {
  _channel?.close()
  _channel = null
}
