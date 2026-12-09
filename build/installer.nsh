; A second desktop icon that opens the practice (demo) mode. Its sample data is kept apart from the real data.
!macro customInstall
  CreateShortCut "$DESKTOP\Canteen PRACTICE.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--demo" "$INSTDIR\resources\practice.ico" 0 SW_SHOWNORMAL "" "Practice with sample data. Nothing here is real."
!macroend

!macro customUnInstall
  Delete "$DESKTOP\Canteen PRACTICE.lnk"
!macroend
