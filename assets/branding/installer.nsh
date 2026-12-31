; NSIS uses APP_FILENAME to choose the installation directory. Keep the
; executable name independent for existing shortcuts and CLI launchers.
!undef APP_FILENAME
!define APP_FILENAME "${PRODUCT_NAME}"

!include nsDialogs.nsh

!ifndef BUILD_UNINSTALLER
Var boothOptionsMode
Var boothInstallCli
Var boothEnableApi
Var boothCliCheckbox
Var boothApiCheckbox
Var boothOptionsHeadingFont
Var boothNewProfile
Var boothBypassPhotoReview
Var boothPhotoCheckbox
Var boothPhotoChanged
Var boothPhotoInitial
Var boothPrivacyInitial
Var boothPrivacyChoice
Var boothPrivacyCheckbox
!endif

!macro customHeader
!ifndef BUILD_UNINSTALLER
; The directory page is already registered. Let the stock install section
; retain existing shortcuts when the selected destination has the old app.
!ifdef allowToChangeInstallationDirectory
  !undef allowToChangeInstallationDirectory
!endif

; Store choices per install scope. Updates that skip the page reuse them.
Function LoadBoothSetupOptions
  ${If} $boothOptionsMode == $installMode
    Return
  ${EndIf}
  StrCpy $boothOptionsMode "$installMode"
  ClearErrors
  ReadRegDWORD $boothInstallCli SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KaraBoothAddCli
  ${If} ${Errors}
    StrCpy $boothInstallCli ${BST_CHECKED}
  ${EndIf}
  ClearErrors
  ReadRegDWORD $boothEnableApi SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KaraBoothEnableApi
  ${If} ${Errors}
    StrCpy $boothEnableApi ${BST_CHECKED}
  ${EndIf}
FunctionEnd

; The consent record belongs to the Windows account using Setup, regardless
; of the installation scope. Only recognize the format written by KaraBooth.
; An unreadable or unfamiliar existing record must be changed in Preferences.
Function ReadBoothPrivacyChoice
  StrCpy $R0 "unavailable"
  StrCpy $R5 "unavailable"
  StrCpy $R6 ${BST_UNCHECKED}
  ReadEnvStr $R1 "APPDATA"
  ${If} $R1 == ""
    Return
  ${EndIf}
  StrCpy $R5 "new"
  ${If} ${FileExists} "$R1\proper-karaoke-booth\settings.json"
    StrCpy $R5 "existing"
    ; Read the canonical boolean written by Preferences. The CLI revalidates
    ; settings. An untouched checkbox never overwrites an existing profile.
    ClearErrors
    FileOpen $R2 "$R1\proper-karaoke-booth\settings.json" r
    ${IfNot} ${Errors}
      StrCpy $R4 0
      photoLoop:
        ClearErrors
        FileRead $R2 $R3
        IfErrors photoDone
        StrCpy $R3 $R3 30
        ${If} $R3 == '  "photoReviewRequired": false'
          StrCpy $R6 ${BST_CHECKED}
          Goto photoDone
        ${EndIf}
        IntOp $R4 $R4 + 1
        IntCmp $R4 100000 photoDone photoLoop photoDone
      photoDone:
      FileClose $R2
    ${EndIf}
  ${EndIf}
  StrCpy $R1 "$R1\proper-karaoke-booth\local-show-presence.json"
  ${IfNot} ${FileExists} "$R1"
    StrCpy $R0 ${BST_UNCHECKED}
    Return
  ${EndIf}
  ClearErrors
  FileOpen $R2 "$R1" r
  ${If} ${Errors}
    Return
  ${EndIf}
  StrCpy $R3 ""
  StrCpy $R4 ""
  FileRead $R2 $R3 256
  FileRead $R2 $R4 1
  FileClose $R2
  ${If} $R4 == ""
    ${If} $R3 == '{"version":1,"enabled":true}$\n'
      StrCpy $R0 ${BST_CHECKED}
    ${ElseIf} $R3 == '{"version":1,"enabled":false}$\n'
      StrCpy $R0 ${BST_UNCHECKED}
    ${EndIf}
  ${EndIf}
FunctionEnd

Function WriteBoothPrivacyChoice
  ; The installed CLI uses the same validated consent writer as Preferences.
  ; $R1/$R2 are the observed and chosen states from the interactive page.
  nsExec::ExecToLog /TIMEOUT=10000 '"$INSTDIR\karabooth-cli.exe" --setup-local-show-activity $R1 $R2'
  Pop $R0
FunctionEnd

Function WriteBoothFirstRunDefaults
  nsExec::ExecToLog /TIMEOUT=10000 '"$INSTDIR\karabooth-cli.exe" --setup-profile-defaults $R1 $R2'
  Pop $R0
FunctionEnd

Function RecordBoothPhotoChoice
  Pop $0
  StrCpy $boothPhotoChanged "yes"
FunctionEnd

Function WriteBoothPhotoChoice
  nsExec::ExecToLog /TIMEOUT=10000 '"$INSTDIR\karabooth-cli.exe" --setup-photo-choice $R1'
  Pop $R0
FunctionEnd

Function ShowBoothSetupOptions
  Call LoadBoothSetupOptions
  StrCpy $R0 "unavailable"
  StrCpy $R5 "unavailable"
  ${If} ${UAC_IsInnerInstance}
    !insertmacro UAC_AsUser_Call Function ReadBoothPrivacyChoice ${UAC_SYNCREGISTERS}
  ${Else}
    Call ReadBoothPrivacyChoice
  ${EndIf}
  StrCpy $boothPrivacyInitial $R0
  StrCpy $boothPrivacyChoice $R0
  StrCpy $boothNewProfile $R5
  StrCpy $boothPhotoInitial $R6
  !insertmacro MUI_HEADER_TEXT "KaraBooth Setup Options" "Choose initial settings for KaraBooth on this computer."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${If} $boothOptionsHeadingFont == ""
    CreateFont $boothOptionsHeadingFont "$(^Font)" "$(^FontSize)" "700"
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 11u "Command Line Utility"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $boothOptionsHeadingFont 1
  ${NSD_CreateCheckbox} 0 11u 100% 13u "&Add karabooth-cli to PATH"
  Pop $boothCliCheckbox
  ${NSD_SetState} $boothCliCheckbox $boothInstallCli
  ${NSD_CreateLabel} 0 28u 100% 11u "Local API"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $boothOptionsHeadingFont 1
  ${NSD_CreateCheckbox} 0 39u 100% 13u "&Enable the local API for new profiles"
  Pop $boothApiCheckbox
  ${NSD_SetState} $boothApiCheckbox $boothEnableApi
  ${NSD_CreateLabel} 0 56u 100% 11u "Photo Display"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $boothOptionsHeadingFont 1
  ${NSD_CreateCheckbox} 0 67u 100% 13u "&Allow live photos (bypass photo review)"
  Pop $boothPhotoCheckbox
  ${If} $boothBypassPhotoReview == ""
    StrCpy $boothBypassPhotoReview $boothPhotoInitial
  ${EndIf}
  ${NSD_SetState} $boothPhotoCheckbox $boothBypassPhotoReview
  ${NSD_OnClick} $boothPhotoCheckbox RecordBoothPhotoChoice
  ${NSD_CreateLabel} 12u 81u 90% 11u "Guest photos can appear without your approval."
  Pop $0
  ${NSD_CreateLabel} 0 96u 100% 11u "Privacy"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $boothOptionsHeadingFont 1
  ${NSD_CreateCheckbox} 0 107u 100% 13u "&Share local show activity"
  Pop $boothPrivacyCheckbox
  ${If} $boothPrivacyInitial == "unavailable"
    EnableWindow $boothPrivacyCheckbox 0
    ${NSD_CreateLabel} 12u 121u 90% 18u "Existing preference unavailable. Change it in Preferences."
  ${Else}
    ${NSD_SetState} $boothPrivacyCheckbox $boothPrivacyInitial
    ${NSD_CreateLabel} 12u 121u 90% 18u "Send a private activity signal to TPV.$\nAlso enables incident sharing on a new profile."
  ${EndIf}
  Pop $0
  nsDialogs::Show
FunctionEnd

Function SaveBoothSetupOptions
  ${NSD_GetState} $boothCliCheckbox $boothInstallCli
  ${NSD_GetState} $boothApiCheckbox $boothEnableApi
  ${NSD_GetState} $boothPhotoCheckbox $boothBypassPhotoReview
  ${If} $boothPrivacyInitial != "unavailable"
    ${NSD_GetState} $boothPrivacyCheckbox $boothPrivacyChoice
  ${EndIf}
FunctionEnd
!endif
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to KaraBooth Setup"
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro WaitForUpgradeCaller
  System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i R9) p.R6'
  ${If} $R6 != 0
    System::Call 'kernel32::WaitForSingleObject(p R6, i 30000) i.R7'
    System::Call 'kernel32::CloseHandle(p R6)'
    ${If} $R7 != 0
      SetErrorLevel 1618
      Quit
    ${EndIf}
  ${EndIf}
!macroend

!macro customInit
  Call LoadBoothSetupOptions
  ; Only the verified CLI path passes these switches. Allow both installed
  ; executables to exit normally before the stock uninstaller moves files.
  ${If} ${Silent}
    ${GetParameters} $R8
    ${GetOptions} $R8 "/TPVCLI=" $R9
    ${IfNot} ${Errors}
      !insertmacro WaitForUpgradeCaller
      ${GetOptions} $R8 "/TPVWRAPPER=" $R9
      ${IfNot} ${Errors}
        !insertmacro WaitForUpgradeCaller
      ${EndIf}
      ${GetOptions} $R8 "/TPVPATH=" $R9
      ${If} $R9 == "1"
      ${OrIf} $R9 == "0"
        StrCpy $boothInstallCli $R9
      ${EndIf}
      ${GetOptions} $R8 "/TPVAPI=" $R9
      ${If} $R9 == "1"
      ${OrIf} $R9 == "0"
        StrCpy $boothEnableApi $R9
      ${EndIf}
    ${EndIf}
    ClearErrors
  ${EndIf}
  ; A silent first install defaults to Program Files. Deploy it from an
  ; elevated process, or use /currentuser for an unattended per-user install.
  ${If} ${Silent}
  ${AndIf} $installMode == "all"
  ${AndIf} $hasPerMachineInstallation == "0"
  ${AndIfNot} ${UAC_IsAdmin}
    SetErrorLevel 740
    Quit
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Page custom ShowBoothSetupOptions SaveBoothSetupOptions
  !define MUI_FINISHPAGE_RUN_TEXT "Launch KaraBooth"
  ; The stock directory-page callback appends APP_FILENAME to a path without
  ; that folder name. Bypass it for an existing registered install directory.
  !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !define MUI_PAGE_CUSTOMFUNCTION_PRE boothInstFilesPre
  Function boothInstFilesPre
    Push $0
    ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 == ""
    ${OrIf} $0 != $INSTDIR
      Call instFilesPre
    ${EndIf}
    Pop $0
  FunctionEnd
!macroend

; Update the Start shortcut after the stock installer preserves or renames it.
!macro UpdateStartMenuSearchTerms
  ; Recover a missing Start entry while retaining the existing link in-place.
  ${IfNot} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ${If} ${FileExists} "$newStartMenuLink"
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
      System::Call "shell32::SHChangeNotify(i0x2,i5,w '$newStartMenuLink',p0)"
    ${EndIf}
  ${EndIf}
  ${If} ${FileExists} "$newStartMenuLink"
    System::Store S
    StrCpy $3 "$newStartMenuLink"
    StrCpy $4 "KaraBooth; TPV; Proper; Proper Volume; The Proper Volume; Karaoke; Karaoke App; Host; Booth; Karaoke Booth; Karaoke Host; Karaoke Player; CDG; LRC; Karaoke Nerds; YouTube"
    ; IShellLinkW and IPersistFile work on the original .lnk, including its AUMID.
    System::Call "ole32::CoCreateInstance(g'{00021401-0000-0000-C000-000000000046}',p0,i1,g'{000214F9-0000-0000-C000-000000000046}',*p.r1)i.r0"
    ${If} $0 = 0
      System::Call "$1->0(g'{0000010B-0000-0000-C000-000000000046}',*p.r2)i.r0"
      ${If} $0 = 0
        System::Call "$2->5(w r3,i2)i.r0"
        ${If} $0 = 0
          System::Call "$1->7(w r4)i.r0"
          ${If} $0 = 0
            System::Call "$2->6(w r3,i1)i.r0"
          ${EndIf}
        ${EndIf}
        System::Call "$2->2()"
      ${EndIf}
      System::Call "$1->2()"
    ${EndIf}
    ${If} $0 = 0
      System::Call "shell32::SHChangeNotify(i0x2000,i5,w r3,p0)"
    ${Else}
      DetailPrint "Could not update Booth Start menu search metadata ($0)."
    ${EndIf}
    System::Store L
  ${EndIf}
!macroend

!macro customInstall
  !insertmacro UpdateStartMenuSearchTerms
  ClearErrors
  FileOpen $0 "$INSTDIR\resources\tpv-booth-installed" w
  ${IfNot} ${Errors}
    FileClose $0
  ${EndIf}
  WriteRegDWORD SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KaraBoothAddCli $boothInstallCli
  WriteRegDWORD SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KaraBoothEnableApi $boothEnableApi
  ${If} $boothEnableApi == ${BST_CHECKED}
    ClearErrors
    FileOpen $0 "$INSTDIR\resources\tpv-booth-local-api-default" w
    ${IfNot} ${Errors}
      FileClose $0
    ${EndIf}
  ${EndIf}
  ${If} $boothInstallCli == ${BST_CHECKED}
    StrCpy $1 "--register-windows-path"
    ${If} $installMode == "all"
      StrCpy $1 "--register-windows-path-machine"
    ${EndIf}
    nsExec::ExecToLog /TIMEOUT=10000 '"$INSTDIR\karabooth-cli.exe" $1'
    Pop $0
    ${If} $0 != "0"
      DetailPrint "KaraBooth was installed, but the CLI could not be added to PATH."
      MessageBox MB_OK|MB_ICONEXCLAMATION "The CLI could not be added to PATH. Use Preferences > Local API and CLI to set up the command for your account." /SD IDOK
    ${EndIf}
  ${EndIf}
  ; Silent upgrades and pages left unchanged never modify a user's consent.
  ${IfNot} ${Silent}
  ${AndIf} $boothPrivacyInitial != ""
  ${AndIf} $boothPrivacyInitial != "unavailable"
  ${AndIf} $boothPrivacyChoice != $boothPrivacyInitial
    StrCpy $R1 $boothPrivacyInitial
    StrCpy $R2 $boothPrivacyChoice
    StrCpy $R0 "not-run"
    ${If} ${UAC_IsInnerInstance}
      !insertmacro UAC_AsUser_Call Function WriteBoothPrivacyChoice ${UAC_SYNCREGISTERS}|${UAC_SYNCINSTDIR}
    ${Else}
      Call WriteBoothPrivacyChoice
    ${EndIf}
    ${If} $R0 != "0"
      MessageBox MB_OK|MB_ICONEXCLAMATION "KaraBooth was installed, but your privacy choice could not be saved. Review Share local show activity in Preferences > Updates & Support > Analytics." /SD IDOK
    ${EndIf}
  ${EndIf}
  ; Apply only an explicitly edited photo preference on upgrade.
  ${IfNot} ${Silent}
  ${AndIf} $boothNewProfile == "existing"
  ${AndIf} $boothPhotoChanged == "yes"
  ${AndIf} $boothBypassPhotoReview != ""
    StrCpy $R1 $boothBypassPhotoReview
    StrCpy $R0 "not-run"
    ${If} ${UAC_IsInnerInstance}
      !insertmacro UAC_AsUser_Call Function WriteBoothPhotoChoice ${UAC_SYNCREGISTERS}|${UAC_SYNCINSTDIR}
    ${Else}
      Call WriteBoothPhotoChoice
    ${EndIf}
    ${If} $R0 != "0"
      MessageBox MB_OK|MB_ICONEXCLAMATION "KaraBooth was installed, but the photo setting could not be saved. Check Photo Display in Preferences." /SD IDOK
    ${EndIf}
  ${EndIf}
  ; Scope first-run defaults to the installing Windows account, even for all-users Setup.
  ${IfNot} ${Silent}
  ${AndIf} $boothNewProfile == "new"
  ${AndIf} $boothBypassPhotoReview != ""
    StrCpy $R1 $boothBypassPhotoReview
    StrCpy $R2 ${BST_UNCHECKED}
    ${If} $boothPrivacyChoice == ${BST_CHECKED}
      StrCpy $R2 ${BST_CHECKED}
    ${EndIf}
    StrCpy $R0 "not-run"
    ${If} ${UAC_IsInnerInstance}
      !insertmacro UAC_AsUser_Call Function WriteBoothFirstRunDefaults ${UAC_SYNCREGISTERS}|${UAC_SYNCINSTDIR}
    ${Else}
      Call WriteBoothFirstRunDefaults
    ${EndIf}
    ${If} $R0 != "0"
      MessageBox MB_OK|MB_ICONEXCLAMATION "KaraBooth was installed, but your new profile choices could not be saved. Review Photo Display and Analytics in Preferences." /SD IDOK
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  StrCpy $1 "--unregister-windows-path"
  ${If} $installMode == "all"
    StrCpy $1 "--unregister-windows-path-machine"
  ${EndIf}
  IfFileExists "$INSTDIR\karabooth-cli.exe" 0 +3
  nsExec::ExecToLog /TIMEOUT=10000 '"$INSTDIR\karabooth-cli.exe" $1'
  Pop $0
!macroend
