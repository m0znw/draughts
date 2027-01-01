Set objShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

backendPath = fso.GetParentFolderName(WScript.ScriptFullName)
envPath = fso.BuildPath(backendPath, ".env")

password = InputBox("Enter PostgreSQL password for user 'postgres':", "PostgreSQL Password Configuration")

If password = "" Then
    WScript.Echo "Password not provided. Configuration cancelled."
    WScript.Quit 1
End If

' URL encode the password
encodedPassword = Replace(password, "%", "%25")
encodedPassword = Replace(encodedPassword, " ", "%20")
encodedPassword = Replace(encodedPassword, ":", "%3A")
encodedPassword = Replace(encodedPassword, "@", "%40")
encodedPassword = Replace(encodedPassword, "/", "%2F")
encodedPassword = Replace(encodedPassword, "?", "%3F")
encodedPassword = Replace(encodedPassword, "&", "%26")
encodedPassword = Replace(encodedPassword, "=", "%3D")

databaseUrl = "postgresql://postgres:" & encodedPassword & "@localhost:5432/draughts_dev?schema=public"

envContent = "NODE_ENV=development" & vbCrLf & _
             "PORT=5000" & vbCrLf & _
             "FRONTEND_URL=http://localhost:5173" & vbCrLf & _
             "DATABASE_URL=""" & databaseUrl & """" & vbCrLf

Set envFile = fso.CreateTextFile(envPath, True)
envFile.Write envContent
envFile.Close

WScript.Echo "DATABASE_URL updated in .env"
