Option Explicit
Dim shell, fso, scriptPath, powershellPath, command, flag, exitCode
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptPath = fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), "Run-Daily.ps1")
powershellPath = shell.ExpandEnvironmentStrings("%WINDIR%\System32\WindowsPowerShell\v1.0\powershell.exe")
command = """" & powershellPath & """ -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & scriptPath & """"
If WScript.Arguments.Count > 1 Then WScript.Quit 2
If WScript.Arguments.Count = 1 Then
    flag = WScript.Arguments(0)
    If flag <> "-CatchUp" And flag <> "-CheckOnly" And flag <> "-Force" And flag <> "-RepairNotice" Then WScript.Quit 2
    command = command & " " & flag
End If
exitCode = shell.Run(command, 0, True)
WScript.Quit exitCode
