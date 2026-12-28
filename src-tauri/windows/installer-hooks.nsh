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

; The installer's own search for an MSI compares name and publisher, so it misses an MSI from before
; #1638, whose publisher was `nixe`. Like that search: not in a silent install, and the MSI goes.
; `/passive` shows its progress and needs no click, `/norestart` keeps it from restarting Windows.
; A running app is closed first: the template checks that only later, and a cancel there would leave
; no installation at all.
; The macros of the template write to $0 to $3, so what is used after one is in a variable of its own.
Var NixeOldMsi ; product code, the name of the uninstall key
Var NixeOldMsiApp
!macro NIXE_REMOVE_OLD_MSI
  Push $0
  Push $1
  Push $R0
  Push $R1
  Push $R2
  StrCpy $0 0
  nixe_msi_loop:
    EnumRegKey $1 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall" $0
    StrCmp $1 "" nixe_msi_done
    IntOp $0 $0 + 1
    ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$1" "DisplayName"
    ReadRegStr $R1 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$1" "Publisher"
    StrCmpS "$R0|$R1" "Nixe|nixe" 0 nixe_msi_loop
    ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$1" "UninstallString"
    ${StrCase} $R1 $R0 "L"
    ${StrLoc} $R2 $R1 "msiexec" ">"
    StrCmp $R2 0 0 nixe_msi_loop
    StrCpy $NixeOldMsi $1
    ReadRegStr $NixeOldMsiApp HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$1" "InstallLocation"

  ${IfThen} $PassiveMode != 1 ${|} MessageBox MB_OKCANCEL|MB_ICONINFORMATION "An earlier MSI installation of Nixe was found. It is uninstalled first." IDCANCEL nixe_msi_cancel ${|}
  ; Finds processes by the full path. The location ends with a backslash, GetFullPathName drops the second one.
  GetFullPathName $NixeOldMsiApp "$NixeOldMsiApp\${MAINBINARYNAME}.exe"
  !insertmacro CheckIfAppIsRunning "$NixeOldMsiApp" "${PRODUCTNAME}"
  ClearErrors
  ExecWait '"$SYSDIR\msiexec.exe" /x $NixeOldMsi /passive /norestart' $R1
  ${If} ${Errors}
    Goto nixe_msi_failed
  ${EndIf}
  ; 3010: uninstalled, a restart is pending.
  ${If} $R1 <> 0
  ${AndIf} $R1 <> 3010
    Goto nixe_msi_failed
  ${EndIf}
  ; Has the template create the shortcuts that went with the MSI, also with `/NS`.
  StrCpy $WixUninstallKey "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$NixeOldMsi"
  Goto nixe_msi_done

  nixe_msi_failed:
    Abort "$(unableToUninstall)"
  nixe_msi_cancel:
    Abort
  nixe_msi_done:
  Pop $R2
  Pop $R1
  Pop $R0
  Pop $1
  Pop $0
!macroend

; Before the first page: the reinstall page runs the old uninstaller in the folder of the new key.
!define MUI_CUSTOMFUNCTION_GUIINIT NixeKeepInstallDir
Function NixeKeepInstallDir
  !insertmacro NIXE_KEEP_INSTALL_DIR
FunctionEnd

; A silent install (`/S`) has no GUI.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro NIXE_KEEP_INSTALL_DIR
  ${IfNot} ${Silent}
    !insertmacro NIXE_REMOVE_OLD_MSI
  ${EndIf}
  ; After the MSI is gone: its uninstall removes the folder.
  SetOutPath $INSTDIR
!macroend

; Only the values the old NSIS installer wrote; an MSI keeps its own values in the same key.
!macro NSIS_HOOK_POSTINSTALL
  DeleteRegValue SHCTX "Software\nixe\Nixe" ""
  DeleteRegValue HKCU "Software\nixe\Nixe" "Installer Language"
  DeleteRegKey /ifempty SHCTX "Software\nixe\Nixe"
  DeleteRegKey /ifempty SHCTX "Software\nixe"
!macroend
