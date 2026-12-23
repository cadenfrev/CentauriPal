; Spoolink for Windows: one installer that sets up everything on this
; computer, then walks through Tailscale so the app works away from home.
; Built on Linux or Windows with NSIS 3 (see build.sh). No admin rights:
; everything goes into the user's own AppData folder.

Unicode true
!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef STAGE
  !define STAGE "stage"
!endif
!define APP "Spoolink"
!define PORT "8787"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Spoolink"

Name "${APP}"
Caption "${APP} Setup"
OutFile "${OUTFILE}"
RequestExecutionLevel user
; Same folder as earlier versions, so saved printers and projects stay.
InstallDir "$LOCALAPPDATA\CentauriAnywhere"
SetCompressor /SOLID lzma
ManifestDPIAware true
BrandingText "${APP} ${VERSION}"
ShowInstDetails show

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} Setup"
VIAddVersionKey "CompanyName" "${APP}"
VIAddVersionKey "LegalCopyright" "${APP}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "StrFunc.nsh"
${StrLoc}

Var FinishText
Var TsState
Var TsDetail
Var TsMsg
Var Dlg
Var Row1
Var Row2
Var Row3
Var Action
Var Note
Var Busy

!define MUI_ICON "spoolink.ico"
!define MUI_UNICON "spoolink.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "header.bmp"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "Welcome to Spoolink"
!define MUI_WELCOMEPAGE_TEXT "Spoolink lets you watch and control your 3D printers from your phone, at home or anywhere.$\r$\n$\r$\nThis sets up the small Spoolink helper on this computer. It starts by itself when you sign in to Windows and runs quietly in the background.$\r$\n$\r$\nNo admin rights are needed. Your saved printers and projects are kept.$\r$\n$\r$\nClick Install to begin."
!define MUI_WELCOMEPAGE_TITLE_3LINES
!insertmacro MUI_PAGE_WELCOME

!define MUI_PAGE_HEADER_TEXT "Installing Spoolink"
!define MUI_PAGE_HEADER_SUBTEXT "This takes about a minute."
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "Spoolink is installed and running"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "Next: set up away-from-home access."
!insertmacro MUI_PAGE_INSTFILES

Page custom TailscalePage TailscaleLeave

!define MUI_FINISHPAGE_TITLE "Spoolink is ready"
!define MUI_FINISHPAGE_TEXT "$FinishText"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open Spoolink to connect your phone"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenSpoolink
!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"


; ------------------------------------------------------------------ helpers

; Asks Spoolink (running in the background) about Tailscale. It answers
; "STATE|link-or-address|message". Spoolink runs the Tailscale commands
; itself, so they keep waiting for approvals after this page moves on.
!macro TsRun ARG SECS
  nsExec::ExecToStack 'curl.exe -s -f -m ${SECS} "http://localhost:${PORT}/setup/ts?do=${ARG}"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    StrCpy $1 "NOBRIDGE||"
  ${EndIf}
  Call ParseTs
!macroend

Function ParseTs
  ; Keep only the first line.
  ${StrLoc} $3 $1 "$\n" ">"
  ${If} $3 != ""
    StrCpy $1 $1 $3
  ${EndIf}
  ${StrLoc} $3 $1 "$\r" ">"
  ${If} $3 != ""
    StrCpy $1 $1 $3
  ${EndIf}
  StrCpy $TsDetail ""
  StrCpy $TsMsg ""
  ${StrLoc} $2 $1 "|" ">"
  ${If} $2 == ""
    StrCpy $TsState "NOBRIDGE"
    Return
  ${EndIf}
  StrCpy $TsState $1 $2
  IntOp $2 $2 + 1
  StrCpy $TsDetail $1 "" $2
  ${StrLoc} $2 $TsDetail "|" ">"
  ${If} $2 != ""
    IntOp $3 $2 + 1
    StrCpy $TsMsg $TsDetail "" $3
    StrCpy $TsDetail $TsDetail $2
  ${EndIf}
FunctionEnd

Function WaitForSpoolink
  StrCpy $R0 0
  ${Do}
    nsExec::Exec 'curl.exe -s -f -m 2 http://localhost:${PORT}/api/health'
    Pop $0
    ${If} $0 == 0
      Return
    ${EndIf}
    Sleep 1000
    IntOp $R0 $R0 + 1
  ${LoopUntil} $R0 >= 40
FunctionEnd

; ------------------------------------------------------------------ install

Section "Spoolink" SecMain
  SetShellVarContext current

  DetailPrint "Closing an older Spoolink if it is running..."
  nsExec::Exec 'curl.exe -s -m 3 -X POST http://localhost:${PORT}/setup/quit'
  Sleep 2500

  DetailPrint "Copying Spoolink..."
  ; Replace the program files, never the saved data in $INSTDIR\data.
  RMDir /r "$INSTDIR\bridge\src"
  RMDir /r "$INSTDIR\bridge\public"
  RMDir /r "$INSTDIR\bridge\app-web"
  RMDir /r "$INSTDIR\bridge\node_modules"
  SetOutPath "$INSTDIR\bridge"
  File /r "${STAGE}\bridge\*.*"
  SetOutPath "$INSTDIR\node"
  File "${STAGE}\node\node.exe"
  SetOutPath "$INSTDIR"
  File "${STAGE}\start-bridge.vbs"
  File "${STAGE}\open-spoolink.vbs"
  File "spoolink.ico"
  CreateDirectory "$INSTDIR\data"

  DetailPrint "Making Spoolink start when you sign in..."
  ; Shortcuts from before the app was called Spoolink.
  Delete "$SMSTARTUP\Centauri Anywhere.vbs"
  Delete "$SMPROGRAMS\Centauri Anywhere setup.url"
  Delete "$DESKTOP\Centauri Anywhere setup.url"
  Delete "$SMSTARTUP\Spoolink.vbs"
  Delete "$SMPROGRAMS\Spoolink setup.url"
  Delete "$DESKTOP\Spoolink setup.url"
  CreateShortcut "$SMSTARTUP\Spoolink.lnk" "$SYSDIR\wscript.exe" '//nologo "$INSTDIR\start-bridge.vbs"' "$INSTDIR\spoolink.ico" 0 SW_SHOWMINIMIZED "" "Starts Spoolink in the background"
  CreateShortcut "$SMPROGRAMS\Spoolink.lnk" "$SYSDIR\wscript.exe" '//nologo "$INSTDIR\open-spoolink.vbs"' "$INSTDIR\spoolink.ico" 0 SW_SHOWNORMAL "" "Open Spoolink"
  CreateShortcut "$DESKTOP\Spoolink.lnk" "$SYSDIR\wscript.exe" '//nologo "$INSTDIR\open-spoolink.vbs"' "$INSTDIR\spoolink.ico" 0 SW_SHOWNORMAL "" "Open Spoolink"

  DetailPrint "Adding Spoolink to Apps..."
  WriteUninstaller "$INSTDIR\Uninstall Spoolink.exe"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\spoolink.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall Spoolink.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" 150000

  DetailPrint "Starting Spoolink..."
  Exec '"$SYSDIR\wscript.exe" //nologo "$INSTDIR\start-bridge.vbs"'
  Call WaitForSpoolink
  nsExec::Exec 'curl.exe -s -f -m 2 http://localhost:${PORT}/api/health'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "Spoolink did not start. The details are in:$\r$\n$INSTDIR\bridge.log$\r$\n$\r$\nIf Windows asked whether Node.js may use the network, choose Allow, then open Spoolink from the Start menu." /SD IDOK
  ${Else}
    DetailPrint "Spoolink is running."
  ${EndIf}

  ; The slicer is a 124 MB download; Spoolink fetches it in the background
  ; and shows progress on its page.
  ${IfNot} ${FileExists} "$INSTDIR\orca\orca-slicer.exe"
    DetailPrint "Downloading the slicer in the background (124 MB)..."
    nsExec::Exec 'curl.exe -s -m 5 -X POST http://localhost:${PORT}/setup/install-slicer'
  ${EndIf}
SectionEnd

; ------------------------------------------------------- away from home page

Function TailscalePage
  !insertmacro MUI_HEADER_TEXT "Use Spoolink away from home" "Spoolink uses Tailscale (free) so your phone can reach this computer from anywhere. Nothing goes on your phone."
  nsDialogs::Create 1018
  Pop $Dlg
  ${If} $Dlg == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 20u "Three quick steps on this computer. This page checks each one for you."
  Pop $0
  ${NSD_CreateLabel} 10u 22u 100% 12u ""
  Pop $Row1
  ${NSD_CreateLabel} 10u 35u 100% 12u ""
  Pop $Row2
  ${NSD_CreateLabel} 10u 48u 100% 12u ""
  Pop $Row3
  ; Segoe UI Symbol has the tick, arrow and circle (and normal letters), so
  ; they never show as boxes.
  CreateFont $1 "Segoe UI Symbol" 10 400
  SendMessage $Row1 ${WM_SETFONT} $1 1
  SendMessage $Row2 ${WM_SETFONT} $1 1
  SendMessage $Row3 ${WM_SETFONT} $1 1
  ${NSD_CreateButton} 10u 64u 200u 16u ""
  Pop $Action
  ${NSD_OnClick} $Action OnTsAction
  ${NSD_CreateButton} 216u 64u 70u 16u "Check again"
  Pop $0
  ${NSD_OnClick} $0 OnTsCheck
  ${NSD_CreateLabel} 10u 85u 290u 36u ""
  Pop $Note
  ${NSD_CreateLabel} 0 -20u 100% 18u "You can skip this and click Next. Spoolink still works on your home Wi-Fi, and you can finish this later from the Spoolink page."
  Pop $0

  StrCpy $Busy 0
  Call TsRefresh
  ${NSD_CreateTimer} OnTsTimer 4000
  nsDialogs::Show
FunctionEnd

Function TailscaleLeave
  ${NSD_KillTimer} OnTsTimer
  ${If} $TsState == "READY"
    StrCpy $FinishText "Spoolink is running on this computer and works from anywhere:$\r$\n$TsDetail$\r$\n$\r$\nOpen Spoolink, then scan its QR code with your phone or type the 6-digit code in the app."
  ${Else}
    StrCpy $FinishText "Spoolink is running on this computer. For now it works on your home Wi-Fi.$\r$\n$\r$\nOpen Spoolink, then scan its QR code with your phone or type the 6-digit code in the app. To use it away from home later, follow the Away from home steps on that page."
  ${EndIf}
FunctionEnd

Function OnTsTimer
  ${If} $Busy == 0
    Call TsRefresh
  ${EndIf}
FunctionEnd

Function OnTsCheck
  Pop $0
  Call TsRefresh
FunctionEnd

Function TsRefresh
  !insertmacro TsRun "check" 10
  Call TsShow
FunctionEnd

; Shows a tick, an arrow for the current step, or a circle for later ones.
Function TsShow
  ${If} $TsState == "NOBRIDGE"
    ${NSD_SetText} $Row1 "○  1. Install Tailscale"
    ${NSD_SetText} $Row2 "○  2. Sign in to Tailscale"
    ${NSD_SetText} $Row3 "○  3. Turn on Tailscale Funnel (the away-from-home link)"
    ${NSD_SetText} $Action "Start Spoolink"
    EnableWindow $Action 1
    ${NSD_SetText} $Note "Spoolink isn't running, so these steps can't be checked. Click Start Spoolink."
  ${ElseIf} $TsState == "NOTAILSCALE"
    ${NSD_SetText} $Row1 "→  1. Install Tailscale"
    ${NSD_SetText} $Row2 "○  2. Sign in to Tailscale"
    ${NSD_SetText} $Row3 "○  3. Turn on Tailscale Funnel (the away-from-home link)"
    ${NSD_SetText} $Action "Download and install Tailscale"
    EnableWindow $Action 1
  ${ElseIf} $TsState == "SIGNIN"
    ${NSD_SetText} $Row1 "✓  1. Tailscale is installed"
    ${NSD_SetText} $Row2 "→  2. Sign in to Tailscale"
    ${NSD_SetText} $Row3 "○  3. Turn on Tailscale Funnel (the away-from-home link)"
    ${NSD_SetText} $Action "Sign in to Tailscale"
    EnableWindow $Action 1
  ${ElseIf} $TsState == "FUNNEL"
    ${NSD_SetText} $Row1 "✓  1. Tailscale is installed"
    ${NSD_SetText} $Row2 "✓  2. Signed in to Tailscale"
    ${NSD_SetText} $Row3 "→  3. Turn on Tailscale Funnel (the away-from-home link)"
    ${If} $TsDetail != ""
      ${NSD_SetText} $Action "Open the Tailscale page to allow Funnel"
    ${Else}
      ${NSD_SetText} $Action "Turn on Tailscale Funnel"
    ${EndIf}
    EnableWindow $Action 1
    ${If} $TsMsg != ""
      ${NSD_SetText} $Note "$TsMsg"
    ${EndIf}
  ${Else}
    ${NSD_SetText} $Row1 "✓  1. Tailscale is installed"
    ${NSD_SetText} $Row2 "✓  2. Signed in to Tailscale"
    ${NSD_SetText} $Row3 "✓  3. Tailscale Funnel is on"
    ${NSD_SetText} $Action "All set"
    EnableWindow $Action 0
    ${NSD_SetText} $Note "Your phone can reach Spoolink from anywhere at:$\r$\n$TsDetail$\r$\nClick Next."
  ${EndIf}
FunctionEnd

Function OnTsAction
  Pop $0
  StrCpy $Busy 1
  EnableWindow $Action 0
  ${If} $TsState == "NOBRIDGE"
    ${NSD_SetText} $Note "Starting Spoolink..."
    Exec '"$SYSDIR\wscript.exe" //nologo "$INSTDIR\start-bridge.vbs"'
    Call WaitForSpoolink
    !insertmacro TsRun "check" 10
    ${NSD_SetText} $Note ""
  ${ElseIf} $TsState == "NOTAILSCALE"
    ${NSD_SetText} $Note "Downloading Tailscale..."
    nsExec::Exec 'curl.exe -L -s -f -m 300 -o "$TEMP\tailscale-setup.exe" https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe'
    Pop $0
    ${If} $0 == 0
      ${NSD_SetText} $Note "The Tailscale installer is open. Finish it (Windows may ask for permission), then sign in when Tailscale asks. This page notices by itself."
      ExecShell "open" "$TEMP\tailscale-setup.exe"
    ${Else}
      ${NSD_SetText} $Note "The download didn't work, so the Tailscale download page is open in your browser. Install it from there; this page notices by itself."
      ExecShell "open" "https://tailscale.com/download/windows"
    ${EndIf}
  ${ElseIf} $TsState == "SIGNIN"
    ${NSD_SetText} $Note "Opening Tailscale sign-in..."
    !insertmacro TsRun "login" 30
    ${If} $TsDetail != ""
      ExecShell "open" "$TsDetail"
      ${NSD_SetText} $Note "Sign in in the browser window that opened (Google, Microsoft, Apple or GitHub all work). This page notices by itself."
    ${Else}
      ${NSD_SetText} $Note "Open Tailscale from the Start menu or the tray and choose Log in. This page notices by itself."
    ${EndIf}
  ${ElseIf} $TsState == "FUNNEL"
    ${NSD_SetText} $Note "Turning on Tailscale Funnel. This can take up to half a minute..."
    !insertmacro TsRun "funnel" 45
    ${If} $TsState == "READY"
      ${NSD_SetText} $Note ""
    ${ElseIf} $TsDetail != ""
      ExecShell "open" "$TsDetail"
      ${If} $TsMsg != ""
        ${NSD_SetText} $Note "$TsMsg"
      ${Else}
        ${NSD_SetText} $Note "Tailscale needs your OK once to turn on Funnel and HTTPS for your account. In the browser window that opened, sign in if asked and press Enable / Allow. This page ticks the step by itself."
      ${EndIf}
    ${ElseIf} $TsMsg != ""
      ${NSD_SetText} $Note "Funnel isn't on yet. Tailscale says: $TsMsg"
    ${Else}
      ${NSD_SetText} $Note "Tailscale is still working on it. Give it a minute, then click Check again."
    ${EndIf}
  ${EndIf}
  Call TsShow
  StrCpy $Busy 0
FunctionEnd

Function OpenSpoolink
  Exec '"$SYSDIR\wscript.exe" //nologo "$INSTDIR\open-spoolink.vbs"'
FunctionEnd

; ------------------------------------------------------------------ uninstall

Section "Uninstall"
  SetShellVarContext current
  nsExec::Exec 'curl.exe -s -m 3 -X POST http://localhost:${PORT}/setup/quit'
  Sleep 2000
  Delete "$SMSTARTUP\Spoolink.lnk"
  Delete "$SMPROGRAMS\Spoolink.lnk"
  Delete "$DESKTOP\Spoolink.lnk"
  Delete "$SMSTARTUP\Centauri Anywhere.vbs"
  Delete "$SMPROGRAMS\Centauri Anywhere setup.url"
  Delete "$DESKTOP\Centauri Anywhere setup.url"
  RMDir /r "$INSTDIR\bridge"
  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\orca"
  Delete "$INSTDIR\start-bridge.vbs"
  Delete "$INSTDIR\open-spoolink.vbs"
  Delete "$INSTDIR\spoolink.ico"
  Delete "$INSTDIR\bridge.log"
  Delete "$INSTDIR\Uninstall Spoolink.exe"
  DeleteRegKey HKCU "${UNINST_KEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION "Also delete your saved printers, projects and settings?$\r$\n$\r$\nChoose No to keep them for next time." /SD IDNO IDNO keep
    RMDir /r "$INSTDIR\data"
  keep:
  RMDir "$INSTDIR"
SectionEnd
