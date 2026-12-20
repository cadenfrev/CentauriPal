' Starts the Centauri Anywhere bridge in the background (no window).
Option Explicit
Dim fso, sh, base, node, logFile, env, orca
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
node = base & "\node\node.exe"
logFile = base & "\bridge.log"

If Not fso.FileExists(node) Then
  MsgBox "Centauri Anywhere is not installed correctly. Run the installer again.", 48, "Centauri Anywhere"
  WScript.Quit 1
End If

' Keep the log small.
If fso.FileExists(logFile) Then
  If fso.GetFile(logFile).Size > 5242880 Then fso.DeleteFile logFile, True
End If

Set env = sh.Environment("PROCESS")
env("DATA_DIR") = base & "\data"
env("PATH") = base & "\node;" & env("PATH")
orca = base & "\orca\orca-slicer.exe"
If fso.FileExists(orca) Then env("ORCA_SLICER") = orca

sh.CurrentDirectory = base & "\bridge"
sh.Run "cmd /c """"" & node & """ src\server.js >> """ & logFile & """ 2>&1""", 0, False
