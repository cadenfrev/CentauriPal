' Opens Spoolink on this computer: starts it if it isn't running, then
' opens its page in the browser (QR code, status, away-from-home setup).
Option Explicit
Dim fso, sh, base, i
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)

Function Running()
  On Error Resume Next
  Dim http
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 1000, 1000, 1500, 1500
  http.Open "GET", "http://localhost:8787/api/health", False
  http.Send
  Running = (Err.Number = 0 And http.Status = 200)
End Function

If Not Running() Then
  sh.Run "wscript.exe //nologo """ & base & "\start-bridge.vbs""", 0, False
  For i = 1 To 30
    WScript.Sleep 500
    If Running() Then Exit For
  Next
End If
sh.Run "http://localhost:8787/setup", 1, False
