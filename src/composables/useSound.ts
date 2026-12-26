/**
 * Short interface sounds, synthesised with Web Audio (no audio files to fetch,
 * precache or decode).
 *
 * Deliberately sparse: a sound marks something the lifter finished (a saved
 * set, a PR, a workout), never navigation or a plain tap.
 *
 * Nothing here sets `navigator.audioSession.type`. WebKit gives a page that only
 * uses Web Audio the `ambient` session, which mixes with whatever music is
 * playing and is silenced by the ringer switch, both of which are exactly what
 * a gym app wants. Setting it to `playback` would break both, page-wide.
 *
 * Respects `experience.sounds` (Settings → Experience → Sounds). The rest
 * timer's countdown beeps are separate (useRestTimerAlerts): they are an alarm
 * the user configures, not decoration, so this switch does not mute them.
 */

import { usePreferencesStore } from '../stores/preferences'

export type SoundName = 'save' | 'success' | 'pr'

interface Note {
  /** Hz */
  freq: number
  /** Seconds after the sound starts */
  at: number
  /** Seconds until the note has decayed */
  decay: number
  /** Peak gain, 0–1 */
  gain: number
}

const G5 = 783.99
const C6 = 1046.5
const E6 = 1318.51
const G6 = 1567.98

/** All three are built from one C-major voicing, so they read as one family. */
export const SOUNDS: Record<SoundName, readonly Note[]> = {
  save: [{ freq: G5, at: 0, decay: 0.14, gain: 0.1 }],
  success: [
    { freq: G5, at: 0, decay: 0.2, gain: 0.1 },
    { freq: C6, at: 0.09, decay: 0.32, gain: 0.1 },
  ],
  pr: [
    { freq: G5, at: 0, decay: 0.22, gain: 0.1 },
    { freq: C6, at: 0.08, decay: 0.24, gain: 0.1 },
    { freq: E6, at: 0.16, decay: 0.28, gain: 0.1 },
    { freq: G6, at: 0.24, decay: 0.6, gain: 0.09 },
  ],
}

/** Ramping up from zero over a few ms is what keeps a note from clicking. */
const ATTACK_S = 0.005
/** Exponential ramps cannot reach zero. */
const SILENCE = 0.0001
/** A running context keeps the audio hardware awake, so it is parked when idle. */
const IDLE_SUSPEND_MS = 1500

let ctx: AudioContext | null = null
let idleTimer: ReturnType<typeof setTimeout> | undefined

function soundsAllowed(): boolean {
  // Defensive: Pinia may not be active (e.g. some test setups).
  try {
    return usePreferencesStore().experience?.sounds !== false
  } catch {
    return true
  }
}

function strike(audio: AudioContext, note: Note, start: number): void {
  const t = start + note.at
  const osc = audio.createOscillator()
  const gain = audio.createGain()
  osc.type = 'sine'
  osc.frequency.value = note.freq
  gain.gain.setValueAtTime(SILENCE, t)
  gain.gain.exponentialRampToValueAtTime(note.gain, t + ATTACK_S)
  gain.gain.exponentialRampToValueAtTime(SILENCE, t + note.decay)
  osc.connect(gain)
  gain.connect(audio.destination)
  osc.start(t)
  osc.stop(t + note.decay)
}

async function suspendIdle(): Promise<void> {
  try {
    await ctx?.suspend()
  } catch { /* already closed or interrupted; the next play resumes it */ }
}

/**
 * Must be called from a user gesture's task (every caller is a tap handler):
 * that is what lets iOS start the context. Never throws, since a missing or
 * refused audio device must not break the save it decorates.
 */
function playSound(name: SoundName): void {
  if (!soundsAllowed() || typeof AudioContext === 'undefined') return
  try {
    ctx ??= new AudioContext()
    // Not just 'suspended': iOS also reports 'interrupted' after a phone call.
    if (ctx.state !== 'running') void ctx.resume().catch(() => {})
    for (const note of SOUNDS[name]) strike(ctx, note, ctx.currentTime)
    clearTimeout(idleTimer)
    idleTimer = setTimeout(suspendIdle, IDLE_SUSPEND_MS)
  } catch { /* audio not available */ }
}

export interface UseSoundReturn {
  playSound: (name: SoundName) => void
}

export function useSound(): UseSoundReturn {
  return { playSound }
}
