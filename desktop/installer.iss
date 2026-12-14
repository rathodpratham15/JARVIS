; Inno Setup script for the SAKHA desktop app (Windows).  Build: iscc desktop\installer.iss
[Setup]
AppName=SAKHA
AppVersion=1.0.0
AppPublisher=SAKHA
DefaultDirName={autopf}\SAKHA
DefaultGroupName=SAKHA
OutputDir=dist
OutputBaseFilename=SAKHA-Setup
Compression=lzma
SolidCompression=yes
PrivilegesRequired=lowest
UninstallDisplayIcon={app}\SAKHA.exe
SetupIconFile=SAKHA.ico

[Files]
Source: "dist\SAKHA\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{group}\SAKHA"; Filename: "{app}\SAKHA.exe"
Name: "{autodesktop}\SAKHA"; Filename: "{app}\SAKHA.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Run]
Filename: "{app}\SAKHA.exe"; Description: "Open SAKHA"; Flags: nowait postinstall skipifsilent
