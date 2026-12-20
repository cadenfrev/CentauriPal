' Starts Centauri Anywhere when you sign in to Windows.
Dim sh, script
Set sh = CreateObject("WScript.Shell")
script = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\CentauriAnywhere\start-bridge.vbs"
If CreateObject("Scripting.FileSystemObject").FileExists(script) Then
  sh.Run "wscript.exe //nologo """ & script & """", 0, False
End If
