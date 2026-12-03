; Tauri NSIS installer hooks (bundle.windows.nsis.installerHooks).
;
; An upgrade-in-place overwrites the resources this installer ships but never
; removes the ones an older installer left behind, so remote-packages\ ends up
; holding several runtime archives per platform (7.0.0 next to 7.15.1) and the
; remote bootstrapper could pick a stale one. Clearing the directory before the
; files are copied makes it hold exactly what this installer ships.
!macro NSIS_HOOK_PREINSTALL
  RMDir /r "$INSTDIR\remote-packages"
!macroend
