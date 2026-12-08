; Offer picx under "Open with" and in Windows' Default apps. Installing never changes which app opens photos.
; electron-builder includes this file by its name.

!macro picxType EXT
  WriteRegStr SHELL_CONTEXT "Software\picx\Capabilities\FileAssociations" ".${EXT}" "picx.media"
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "picx.media" ""
!macroend

!macro picxUntype EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "picx.media"
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\picx.media" "" "Photo or video"
  WriteRegStr SHELL_CONTEXT "Software\Classes\picx.media\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\picx.media\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\picx\Capabilities" "ApplicationName" "picx"
  WriteRegStr SHELL_CONTEXT "Software\picx\Capabilities" "ApplicationDescription" "Photo and video manager"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "picx" "Software\picx\Capabilities"
  !insertmacro picxType jpg
  !insertmacro picxType jpeg
  !insertmacro picxType png
  !insertmacro picxType webp
  !insertmacro picxType heic
  !insertmacro picxType heif
  !insertmacro picxType gif
  !insertmacro picxType tif
  !insertmacro picxType tiff
  !insertmacro picxType mp4
  !insertmacro picxType mov
  !insertmacro picxType m4v
  !insertmacro picxType webm
  !insertmacro picxType mkv
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  !insertmacro picxUntype jpg
  !insertmacro picxUntype jpeg
  !insertmacro picxUntype png
  !insertmacro picxUntype webp
  !insertmacro picxUntype heic
  !insertmacro picxUntype heif
  !insertmacro picxUntype gif
  !insertmacro picxUntype tif
  !insertmacro picxUntype tiff
  !insertmacro picxUntype mp4
  !insertmacro picxUntype mov
  !insertmacro picxUntype m4v
  !insertmacro picxUntype webm
  !insertmacro picxUntype mkv
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "picx"
  DeleteRegKey SHELL_CONTEXT "Software\picx\Capabilities"
  DeleteRegKey /ifempty SHELL_CONTEXT "Software\picx"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\picx.media"
!macroend
