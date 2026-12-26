import { usePreferencesStore } from '../stores/preferences'
import { useAnalytics } from './useAnalytics'

export type ExperienceFlag = 'prCelebrations' | 'haptics' | 'sounds' | 'screenWakeLock' | 'restTimerNotification'

/** Flip one experience flag and log it. Its switches span several Settings pages. */
export function useExperienceToggle(): { toggleExperience: (key: ExperienceFlag) => void } {
  const prefs = usePreferencesStore()
  const { logEvent } = useAnalytics()

  function toggleExperience(key: ExperienceFlag) {
    const next = !prefs.experience[key]
    prefs.setExperienceFlag(key, next)
    logEvent('experience_toggle', { key, enabled: next })
  }

  return { toggleExperience }
}
