; Hooks of the NSIS installer (`bundle.windows.nsis.installerHooks`).
;
; The publisher names the registry key that keeps the install folder, `Software\<publisher>\Nixe`.
; Installers before #1638 had no publisher and used `Software\nixe\Nixe`, so an update would miss a
; folder the user chose and install a second copy in the default one. The names are literals: this
; file is included before the installer defines them.

!macro NIXE_KEEP_INSTALL_DIR
  Push $R8
  Push $R9
  ReadRegStr $R8 SHCTX "Software\nixe\Nixe" ""
  ReadRegStr $R9 SHCTX "Software\GravionLabs\Nixe" ""
  ${If} $R8 != ""
  ${AndIf} $R9 == ""
    WriteRegStr SHCTX "Software\GravionLabs\Nixe" "" $R8
    StrCpy $INSTDIR $R8
  ${EndIf}
  Pop $R9
  Pop $R8
!macroend

; Before the first page: the reinstall page runs the old uninstaller in the folder of the new key.
!define MUI_CUSTOMFUNCTION_GUIINIT NixeKeepInstallDir
Function NixeKeepInstallDir
  !insertmacro NIXE_KEEP_INSTALL_DIR
FunctionEnd

; A silent install (`/S`) has no GUI.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro NIXE_KEEP_INSTALL_DIR
  SetOutPath $INSTDIR
!macroend

; Only the values the old NSIS installer wrote; an MSI keeps its own values in the same key.
!macro NSIS_HOOK_POSTINSTALL
  DeleteRegValue SHCTX "Software\nixe\Nixe" ""
  DeleteRegValue HKCU "Software\nixe\Nixe" "Installer Language"
  DeleteRegKey /ifempty SHCTX "Software\nixe\Nixe"
  DeleteRegKey /ifempty SHCTX "Software\nixe"
!macroend
