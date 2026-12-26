/**
 * Native plugin initialization for Capacitor.
 * Only activates when running inside a native shell — no-ops on web.
 */
import { isNative, platform } from './platform'

export async function initNativePlugins(): Promise<void> {
  if (!isNative) return

  if (platform === 'ios') {
    const { StatusBar, Style } = await import('@capacitor/status-bar')
    // The status bar overlays the page, so its text must contrast with the theme
    // behind it. Capacitor names the style after the BACKGROUND: Dark is light
    // text, Light is dark text. Watching the resolved `data-mode` attribute covers
    // every writer (Settings, auto mode, a synced preference) with one listener.
    const root = document.documentElement
    const applyStyle = () =>
      StatusBar.setStyle({ style: root.getAttribute('data-mode') === 'light' ? Style.Light : Style.Dark })
    await applyStyle()
    new MutationObserver(() => void applyStyle()).observe(root, { attributeFilter: ['data-mode'] })
    await StatusBar.setOverlaysWebView({ overlay: true })
  }

  // Configure keyboard behavior for iOS
  const { Keyboard } = await import('@capacitor/keyboard')
  Keyboard.addListener('keyboardWillShow', (info) => {
    document.documentElement.style.setProperty(
      '--keyboard-height',
      `${info.keyboardHeight}px`
    )
  })
  Keyboard.addListener('keyboardWillHide', () => {
    document.documentElement.style.setProperty('--keyboard-height', '0px')
  })
}
