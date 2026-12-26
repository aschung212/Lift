import { useHaptics } from './useHaptics'
import { useSound } from './useSound'

/**
 * The plain "saved" response, one light tap and one soft note, for every save
 * that does not run the set ceremony (editing a set, calendar backfill, a
 * weigh-in). A set logged from the log sheet goes through `useSetLogCeremony`
 * instead, which picks its own single haptic and sound.
 */
export interface UseSaveFeedbackReturn {
  confirmSave: () => void
}

export function useSaveFeedback(): UseSaveFeedbackReturn {
  const { impactLight } = useHaptics()
  const { playSound } = useSound()
  return {
    confirmSave() {
      void impactLight()
      playSound('save')
    },
  }
}
