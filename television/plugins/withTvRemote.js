// Teclas do controle remoto que o React Native puro não entrega ao JavaScript: segurar OK,
// Menu, Canal +/-, números e as teclas de mídia. A MainActivity repassa como evento "tvKey".
const { withMainActivity } = require('@expo/config-plugins');

const IMPORTS = ['android.view.KeyEvent', 'com.facebook.react.ReactApplication', 'com.facebook.react.bridge.Arguments'];

// segurar OK só é tratado quando o item focado tem nativeID começando com "tvlong:"
const CODE = `
  // flixhome-tv-remote
  private var tvHeldKey = 0

  private fun tvEmit(key: String, target: String?) {
    val args = Arguments.createMap()
    args.putString("key", key)
    args.putString("target", target ?: "")
    (application as ReactApplication).reactHost?.currentReactContext?.emitDeviceEvent("tvKey", args)
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val code = event.keyCode
    val focused = currentFocus
    val target = focused?.getTag(com.facebook.react.R.id.view_tag_native_id) as? String
    val isOk = code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER
    if (isOk) {
      // depois de segurar, o resto do aperto é engolido para não virar um clique
      if (tvHeldKey == code) {
        if (event.action == KeyEvent.ACTION_UP) { tvHeldKey = 0; return true }
        if (event.repeatCount > 0) return true
        tvHeldKey = 0
      }
      if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount > 0 && focused != null &&
          target?.startsWith("tvlong:") == true && (event.isLongPress || event.eventTime - event.downTime >= 500)) {
        tvHeldKey = code
        focused.isPressed = false
        tvEmit("longOk", target)
        return true
      }
      return super.dispatchKeyEvent(event)
    }
    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
      val name = when (code) {
        KeyEvent.KEYCODE_DPAD_UP -> "up"
        KeyEvent.KEYCODE_DPAD_DOWN -> "down"
        KeyEvent.KEYCODE_DPAD_LEFT -> "left"
        KeyEvent.KEYCODE_DPAD_RIGHT -> "right"
        KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP -> "channelUp"
        KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> "channelDown"
        KeyEvent.KEYCODE_LAST_CHANNEL -> "lastChannel"
        KeyEvent.KEYCODE_MENU -> "menu"
        KeyEvent.KEYCODE_GUIDE, KeyEvent.KEYCODE_TV_CONTENTS_MENU -> "guide"
        KeyEvent.KEYCODE_PROG_YELLOW, KeyEvent.KEYCODE_BOOKMARK -> "favorite"
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "playPause"
        KeyEvent.KEYCODE_MEDIA_PLAY -> "play"
        KeyEvent.KEYCODE_MEDIA_PAUSE -> "pause"
        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "forward"
        KeyEvent.KEYCODE_MEDIA_REWIND -> "rewind"
        KeyEvent.KEYCODE_MEDIA_NEXT -> "next"
        KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "previous"
        in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> (code - KeyEvent.KEYCODE_0).toString()
        in KeyEvent.KEYCODE_NUMPAD_0..KeyEvent.KEYCODE_NUMPAD_9 -> (code - KeyEvent.KEYCODE_NUMPAD_0).toString()
        else -> null
      }
      if (name != null) tvEmit(name, target)
    }
    return super.dispatchKeyEvent(event)
  }
`;

function patch(source) {
  if (source.includes('flixhome-tv-remote')) return source;
  const missing = IMPORTS.filter(i => !new RegExp(`^import ${i.replace(/\./g, '\\.')}$`, 'm').test(source));
  const out = source.replace(/^(package .+)$/m, `$1\n${missing.map(i => `\nimport ${i}`).join('')}`);
  const start = /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/;
  if (!start.test(out)) throw new Error('withTvRemote: MainActivity não reconhecida');
  return out.replace(start, m => `${m}\n${CODE}`);
}

module.exports = (config) => withMainActivity(config, (cfg) => {
  if (cfg.modResults.language !== 'kt') throw new Error('withTvRemote: esperava MainActivity em Kotlin');
  cfg.modResults.contents = patch(cfg.modResults.contents);
  return cfg;
});
module.exports.patch = patch;
